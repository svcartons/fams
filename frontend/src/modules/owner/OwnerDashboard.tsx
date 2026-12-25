/** The software owner's private page. It has its own password and token, apart from any company. */
import { useCallback, useEffect, useState } from 'react';
import { RestoreBackup } from './RestoreBackup';

type Report = {
  id: number; source: string; severity: 'high' | 'medium' | 'low'; status: string;
  company: number | null; companyName: string | null; user: string; device: string; version: string;
  screen: string; message: string; detail: string; ownerNote: string; count: number;
  firstSeen: string; lastSeen: string;
};
type Pilot = { id: number; name: string; mobile: string; factory: string; city: string; workers: string; note: string; extras: string; called: boolean; email?: string; createdAt: string };
type Summary = { open: number; high: number; today: number };

const TOKEN_KEY = 'fams_owner_token';
const TABS = [['new', 'New'], ['looking', 'Looking'], ['fixed', 'Fixed'], ['', 'All']] as const;
const COLOUR = { high: 'var(--danger, #b91c1c)', medium: 'var(--warning, #b45309)', low: 'var(--muted)' };

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

export function OwnerDashboard() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY));
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState<string>('new');
  const [reports, setReports] = useState<Report[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [pilots, setPilots] = useState<Pilot[]>([]);

  const signOut = useCallback((message = '') => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setReports(null);
    setPilots([]);
    setError(message);
  }, []);

  const call = useCallback(async (path: string, init?: RequestInit) => {
    const res = await fetch(`/api/owner${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && token) signOut('Sign in again.');
      throw new Error(body.error || 'Could not reach the server');
    }
    return body;
  }, [token, signOut]);

  const load = useCallback(async () => {
    try {
      const body = await call(`/reports${tab ? `?status=${tab}` : ''}`);
      setReports(body.reports);
      setSummary(body.summary);
      setPilots((await call('/pilots')).pilots);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [call, tab]);

  useEffect(() => {
    if (!token) return;
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [token, load]);

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const body = await call('/login', { method: 'POST', body: JSON.stringify({ password }) });
      sessionStorage.setItem(TOKEN_KEY, body.token);
      setPassword('');
      setError('');
      setToken(body.token);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const change = async (id: number, patch: { status?: string; ownerNote?: string }) => {
    try {
      await call(`/reports/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const markCalled = async (id: number, called: boolean) => {
    try {
      await call(`/pilots/${id}`, { method: 'PATCH', body: JSON.stringify({ called }) });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!token) {
    return (
      <main className="fams-page flex items-center justify-center min-h-screen p-4">
        <form onSubmit={signIn} className="w-full max-w-sm rounded-lg bg-[var(--surface)] border border-[var(--border)] p-5">
          <h1 className="text-[17px] font-semibold text-[var(--text)] mb-3">Owner dashboard</h1>
          <label className="block text-[12px] text-[var(--muted)] mb-1" htmlFor="owner-password">Owner password</label>
          <input id="owner-password" type="password" className="fams-input w-full" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus required />
          {error && <p className="text-[12px] mt-2" style={{ color: COLOUR.high }} role="alert">{error}</p>}
          <button type="submit" className="fams-btn fams-btn-primary w-full mt-3">Sign in</button>
        </form>
      </main>
    );
  }

  return (
    <main className="fams-page h-screen overflow-y-auto">
      <div className="max-w-4xl mx-auto p-4">
        <header className="flex items-center justify-between gap-2">
          <h1 className="text-[18px] font-semibold text-[var(--text)]">Owner dashboard</h1>
          <div className="flex gap-2">
            <button type="button" className="fams-btn" onClick={() => void load()}>Refresh</button>
            <button type="button" className="fams-btn" onClick={() => signOut()}>Sign out</button>
          </div>
        </header>

        {error && <p className="text-[13px] mt-3" style={{ color: COLOUR.high }} role="alert">{error}</p>}

        <h2 className="text-[15px] font-semibold text-[var(--text)] mt-4 mb-2">Pilot requests</h2>
        {pilots.length === 0 && <p className="text-[13px] text-[var(--muted)]">None yet.</p>}
        <ul className="space-y-2">
          {pilots.map((p) => (
            <li key={p.id} className="rounded-lg bg-[var(--surface)] border border-[var(--border)] p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 text-[13px] text-[var(--text)] break-words">
                <p className="font-medium">{p.factory}, {p.city}</p>
                <p className="text-[12px] text-[var(--muted)]">{p.name}, {p.workers} workers, {when(p.createdAt)}{p.called && ', called'}</p>
                {p.email && (p.email === 'sent'
                  ? <p className="text-[12px] text-[var(--muted)]">Email sent to you</p>
                  : <p className="text-[12px]" style={{ color: COLOUR.high }}>Email not sent: {p.email}</p>)}
                {p.extras && <p className="mt-1 text-[12px] whitespace-pre-wrap">{p.extras}</p>}
                {p.note && <p className="mt-1 whitespace-pre-wrap">{p.note}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <a className="fams-btn" href={`tel:+91${p.mobile}`}>Call {p.mobile}</a>
                <a className="fams-btn" href={`https://wa.me/91${p.mobile}`} target="_blank" rel="noreferrer">WhatsApp</a>
                <button type="button" className="fams-btn" onClick={() => void markCalled(p.id, !p.called)}>{p.called ? 'Not called' : 'Mark called'}</button>
              </div>
            </li>
          ))}
        </ul>

        <RestoreBackup token={token} />

        <h2 className="text-[15px] font-semibold text-[var(--text)] mt-6">Problems</h2>
        {summary && (
          <div className="grid grid-cols-3 gap-2 my-3">
            {([['Open', summary.open], ['Open and high', summary.high], ['Seen in 24 hours', summary.today]] as const).map(([label, value]) => (
              <div key={label} className="rounded-lg bg-[var(--surface)] border border-[var(--border)] p-3">
                <p className="text-[22px] font-semibold text-[var(--text)]">{value}</p>
                <p className="text-[11px] text-[var(--muted)]">{label}</p>
              </div>
            ))}
          </div>
        )}

        <div className="flex gap-2 mb-3">
          {TABS.map(([value, label]) => (
            <button key={label} type="button" aria-pressed={tab === value} className={`fams-btn ${tab === value ? 'fams-btn-primary' : ''}`} onClick={() => setTab(value)}>{label}</button>
          ))}
        </div>

        {reports?.length === 0 && <p className="text-[13px] text-[var(--muted)]">Nothing here.</p>}

        <ul className="space-y-2">
          {reports?.map((r) => (
            <li key={r.id} className="rounded-lg bg-[var(--surface)] border border-[var(--border)]">
              <details>
                <summary className="cursor-pointer p-3">
                  <span className="text-[11px] font-semibold uppercase mr-2" style={{ color: COLOUR[r.severity] }}>{r.severity}</span>
                  <span className="text-[13px] font-medium text-[var(--text)] break-words">{r.message}</span>
                  <span className="block text-[11px] text-[var(--muted)] mt-1">
                    R-{r.id} · {r.source} · {r.companyName ?? (r.company ? `company ${r.company}` : 'company unknown')} · {r.screen} · {r.count}× · last {when(r.lastSeen)}
                  </span>
                </summary>
                <div className="px-3 pb-3 text-[12px] text-[var(--text)] space-y-2">
                  <p><b>Who:</b> {r.user}<br /><b>Device:</b> {r.device || 'unknown'}<br /><b>Version:</b> {r.version || 'unknown'}<br /><b>First seen:</b> {when(r.firstSeen)}</p>
                  {r.detail && <pre className="whitespace-pre-wrap break-words text-[11px] text-[var(--muted)]">{r.detail}</pre>}
                  <textarea className="fams-input w-full" defaultValue={r.ownerNote} placeholder="Your note (saved when you leave the box)" aria-label={`Note on R-${r.id}`} onBlur={(e) => e.target.value !== r.ownerNote && void change(r.id, { ownerNote: e.target.value })} />
                  <div className="flex gap-2">
                    {TABS.filter(([value]) => value && value !== r.status).map(([value, label]) => (
                      <button key={value} type="button" className="fams-btn" onClick={() => void change(r.id, { status: value })}>Mark {label.toLowerCase()}</button>
                    ))}
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
