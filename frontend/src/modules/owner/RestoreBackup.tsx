/** Puts a company back from the backup file on its computer: check the file first, then type the name. */
import { useState } from 'react';

type Checked = { company: number; name: string; currentName: string; createdAt: string; counts: Record<string, number> };
const LABELS: Record<string, string> = { Worker: 'workers', AttendanceEvent: 'check-ins and check-outs', Advance: 'advances', PayrollExport: 'salary files', User: 'sign-ins' };

export function RestoreBackup({ token }: { token: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);

  const send = async (query = '') => {
    const res = await fetch(`/api/owner/restore${query}`, {
      method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Could not reach the server. Look at the company’s data before trying again.');
    return body;
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setSaid(null);
    try {
      await work();
    } catch (err) {
      setSaid({ text: (err as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const restore = () => run(async () => {
    await send(`?company=${checked!.company}`);
    setSaid({ text: `${checked!.currentName} was put back. Everyone there must sign in again.`, bad: false });
    setChecked(null);
    setTyped('');
  });

  return (
    <section>
      <h2 className="text-[15px] font-semibold text-[var(--text)] mt-6 mb-2">Restore a backup</h2>
      <div className="rounded-lg bg-[var(--surface)] border border-[var(--border)] p-3 text-[13px] text-[var(--text)] space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input type="file" accept=".famsbackup" aria-label="Backup file" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setChecked(null); setTyped(''); setSaid(null); }} />
          <button type="button" className="fams-btn" disabled={!file || busy} onClick={() => void run(async () => setChecked(await send()))}>{busy && !checked ? 'Checking…' : 'Check file'}</button>
        </div>
        {checked && (
          <div className="space-y-2">
            <p><b>{checked.currentName}</b>, saved {new Date(checked.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</p>
            <p className="text-[var(--muted)]">{Object.entries(LABELS).map(([table, label]) => `${checked.counts[table] ?? 0} ${label}`).join(', ')}</p>
            <p>Everything this company added or changed after that time is lost. Workers removed after it come back, with their face data, and must be removed again.</p>
            <label className="block" htmlFor="restore-name">Type <b>{checked.currentName}</b> to restore</label>
            <div className="flex flex-wrap gap-2">
              <input id="restore-name" className="fams-input" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
              <button type="button" className="fams-btn fams-btn-primary" disabled={busy || typed.trim() !== checked.currentName} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Restore'}</button>
            </div>
          </div>
        )}
        {said && <p role="alert" style={{ color: said.bad ? 'var(--danger, #b91c1c)' : undefined }}>{said.text}</p>}
      </div>
    </section>
  );
}
