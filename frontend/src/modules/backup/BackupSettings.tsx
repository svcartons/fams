/** Settings > Backup: choose the folder, see the last backup, turn it off. */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { downloadBackup, getBackupStatus, noteFailed, noteOff, noteSaved, type BackupStatus } from './api';
import { askToWrite, canKeepFolder, chooseFolder, folderProblem, forgetFolder, saveBackup, savedFolder } from './folder';
import { fileName, isWhole, KEEP } from './rules';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

export function BackupSettings() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const now = await getBackupStatus();
      setFolderName(canKeepFolder() ? (await savedFolder(now.company))?.name ?? null : null);
      setStatus(now);
    } catch (err) {
      setError(folderProblem(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const run = async (work: () => Promise<string | void>, reportFailure = false) => {
    setBusy(true);
    setError('');
    try {
      const said = await work();
      if (said) toast.success(said);
    } catch (err) {
      setError(folderProblem(err));
      if (reportFailure && status?.on) await noteFailed().catch(() => {});
    } finally {
      await load();
      window.dispatchEvent(new Event('fams:backup-changed'));
      setBusy(false);
    }
  };

  if (!status) return <p className="text-[13px] text-[var(--muted)]">{error || 'Loading…'}</p>;
  const { company } = status;

  const choose = () => run(async () => {
    const folder = await chooseFolder(company);
    if (!folder) return;
    await saveBackup(folder, company);
    return 'Backup saved. FAMS will now save one every day.';
  }, true);
  const saveNow = () => run(async () => {
    const folder = await savedFolder(company);
    if (!folder || !(await askToWrite(folder))) return;
    await saveBackup(folder, company);
    return 'Backup saved on this computer';
  }, true);
  const turnOff = () => {
    if (!confirm('Turn off the daily backup? The files already saved stay on this computer.')) return;
    void run(async () => {
      await forgetFolder(company);
      await noteOff();
      return 'Daily backup turned off';
    });
  };
  const download = () => run(async () => {
    const file = await downloadBackup();
    if (!isWhole(file)) throw new Error('The backup did not finish downloading. Try again.');
    const url = URL.createObjectURL(new Blob([file as BlobPart], { type: 'application/octet-stream' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: fileName(company, new Date()) });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    // Only a company that keeps daily backups is told when they stop, so one download does not switch that on
    if (status.on) await noteSaved();
    return 'Backup downloaded';
  });

  return (
    <div className="fams-settings-card">
      <div className="fams-settings-card-header">
        <div>
          <h2 className="fams-settings-card-title">Daily backup on this computer</h2>
          <p className="fams-settings-card-desc">FAMS saves one copy of your workers, attendance, salary and advances each day.</p>
        </div>
      </div>
      <div className="fams-settings-card-body space-y-4 text-[13px] text-[var(--text)]">
        <p>
          <strong>Last backup:</strong> {status.lastSaved ? `${when(status.lastSaved)}, by ${status.by}` : 'none yet'}
          {folderName && <><br /><strong>Folder on this computer:</strong> {folderName}</>}
        </p>
        {status.on && status.lastFailed && <p className="fams-alert fams-alert-warning" role="alert">A daily backup failed after the last saved copy ({when(status.lastFailed)}). Save a new copy on this computer.</p>}
        {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}

        {!canKeepFolder() ? (
          <p>The daily backup needs Chrome or Edge on a laptop or desktop. On this device you can download a copy by hand.</p>
        ) : !folderName ? (
          <p>Make a new folder, such as “FAMS backup” in Documents, and choose it. If the browser asks, pick “Allow on every visit”.</p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {canKeepFolder() && !folderName && <button type="button" className="fams-btn fams-btn-primary" disabled={busy} onClick={() => void choose()}>{busy ? 'Saving…' : 'Choose folder'}</button>}
          {folderName && <button type="button" className="fams-btn fams-btn-primary" disabled={busy} onClick={() => void saveNow()}>{busy ? 'Saving…' : 'Save backup now'}</button>}
          {folderName && <button type="button" className="fams-btn" disabled={busy} onClick={() => void choose()}>Change folder</button>}
          {!folderName && <button type="button" className="fams-btn" disabled={busy} onClick={() => void download()}>Download a copy</button>}
          {status.on && <button type="button" className="fams-btn" disabled={busy} onClick={turnOff}>Turn off</button>}
        </div>

        <ul className="list-disc pl-5 space-y-1 text-[var(--muted)]">
          <li>An admin must open FAMS on this computer each day, in this browser. You are told if no backup is saved for 3 days.</li>
          <li>The newest {KEEP} files are kept. Older ones are deleted.</li>
          <li>The files are locked. Only your FAMS provider can open one and put your data back.</li>
          <li>Punch photos are not in the backup. Registered faces are, so workers do not have to register again.</li>
        </ul>
      </div>
    </div>
  );
}
