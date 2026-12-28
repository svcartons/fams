/** Saves the day's backup while an admin has FAMS open, and says so when it needs a click. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { settingsHref } from '../../app/components/settingsSections';
import { getBackupStatus, noteFailed, type BackupStatus } from './api';
import { askToWrite, canKeepFolder, folderProblem, hasToday, mayWrite, saveBackup, savedFolder } from './folder';
import { daysSince, LATE_AFTER_DAYS } from './rules';

type Need = { kind: 'click'; company: number } | { kind: 'problem'; text: string } | null;
const EVERY_MS = 60 * 60 * 1000;

export function DailyBackup() {
  const [need, setNeed] = useState<Need>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    let status: BackupStatus | null = null;
    try {
      const current = await getBackupStatus();
      status = current;
      if (current.turnedOff) return setNeed(null); // here or on another computer
      const folder = canKeepFolder() ? await savedFolder(current.company) : undefined;
      if (!folder) {
        const days = daysSince(current.lastSaved, new Date());
        const late = current.on && days !== null && days >= LATE_AFTER_DAYS;
        return setNeed(late ? { kind: 'problem', text: `No backup has been saved for ${days} days. Open FAMS on the computer that keeps them.` } : null);
      }
      if (!(await mayWrite(folder))) return setNeed({ kind: 'click', company: status.company });
      // Two open tabs must not both save
      await navigator.locks.request('fams-backup', { ifAvailable: true }, async (mine) => {
        if (mine && !(await hasToday(folder, current.company))) await saveBackup(folder, current.company);
      });
      setNeed(null);
    } catch (err) {
      if (status?.on) await noteFailed().catch(() => {});
      setNeed({ kind: 'problem', text: `Today’s backup was not saved. ${folderProblem(err)}` });
    }
  }, []);

  useEffect(() => {
    // After the first screen has loaded, so it does not slow the app down
    const first = setTimeout(() => void check(), 15_000);
    const timer = setInterval(() => void check(), EVERY_MS);
    const changed = () => void check();
    window.addEventListener('fams:backup-changed', changed);
    return () => { clearTimeout(first); clearInterval(timer); window.removeEventListener('fams:backup-changed', changed); };
  }, [check]);

  const saveNow = async (company: number) => {
    setBusy(true);
    try {
      const folder = await savedFolder(company);
      if (!folder || !(await askToWrite(folder))) return;
      if (!(await hasToday(folder, company))) await saveBackup(folder, company);
      setNeed(null);
      toast.success('Backup saved on this computer');
    } catch (err) {
      await noteFailed().catch(() => {});
      setNeed({ kind: 'problem', text: folderProblem(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!need) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px] text-[var(--text)] bg-[var(--surface)] border-b border-[var(--border)]">
      {need.kind === 'click' ? (
        <>
          <span className="flex-1 min-w-[200px]">FAMS needs your permission to save today’s backup. Choose “Allow on every visit” and it will not ask again.</span>
          <button type="button" className="fams-btn fams-btn-primary" disabled={busy} onClick={() => void saveNow(need.company)}>{busy ? 'Saving…' : 'Save backup'}</button>
        </>
      ) : (
        <>
          <span className="flex-1 min-w-[200px]">{need.text}</span>
          <Link className="fams-btn" to={settingsHref('backup')}>Open Backup</Link>
        </>
      )}
    </div>
  );
}
