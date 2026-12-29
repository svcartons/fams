/** Payslips for a closed month: pick a worker, see the sheet, print one or all. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronLeft, Link2Off, MessageCircle, Pencil, Printer, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../app/hooks/useAuth';
import { EmptyState, PageShell } from '../../app/components/layout/PageShell';
import { getPayslips, saveFactory, sharePayslip, stopPayslipLink, type Payslip, type PayslipMonth } from './api';
import { PayslipSheet } from './PayslipSheet';
import { lastMonth, money, monthName, shareMessage, type Lang } from './text';
import { usePrint } from './usePrint';
import './payslips.css';

const LANG_KEY = 'fams_payslip_language';
const savedLang = (): Lang => { try { return localStorage.getItem(LANG_KEY) === 'hi' ? 'hi' : 'en'; } catch { return 'en'; } };

export function PayslipsPage() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const asked = params.get('month') ?? '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : lastMonth(new Date());
  const [data, setData] = useState<PayslipMonth | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState('');
  const [find, setFind] = useState('');
  const [lang, setLang] = useState<Lang>(savedLang);
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  /** Shown when the browser would not open WhatsApp by itself */
  const [chat, setChat] = useState<{ employeeCode: string; url: string } | null>(null);
  const { print: printSheets, sheets } = usePrint(data, lang);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    setData(null);
    setError('');
    try {
      const next = await getPayslips(month);
      if (mine === latest.current) setData(next);
    } catch (err) {
      if (mine === latest.current) setError((err as Error).message);
    }
  }, [month]);
  useEffect(() => void load(), [load]);

  const choose = (next: Lang) => {
    setLang(next);
    try { localStorage.setItem(LANG_KEY, next); } catch { /* private window */ }
  };

  const slips = data?.payslips ?? [];
  const wanted = find.trim().toLowerCase();
  const shown = slips.filter((s) => `${s.name} ${s.employeeCode} ${s.department}`.toLowerCase().includes(wanted));
  const slip = shown.find((s) => s.employeeCode === picked) ?? shown[0];

  // The selected mark glides to the next worker instead of jumping
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list.current || !row) return;
    list.current.style.setProperty('--y', `${row.offsetTop}px`);
    list.current.style.setProperty('--h', `${row.offsetHeight}px`);
  });

  const named = () => {
    if (!data?.factory.name) {
      if (isAdmin) setEditing(true);
      toast.error(isAdmin ? 'Add your factory name first. It is printed at the top.' : 'Ask an admin to add the factory name first.');
      return false;
    }
    return true;
  };
  const print = (list: Payslip[]) => { if (named()) printSheets(list); };

  const send = async (s: Payslip) => {
    if (!data || !named()) return;
    // Opened at once, while this is still the person's click, or the browser blocks it
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setSending(true);
    setChat(null);
    try {
      const { token, phone } = await sharePayslip(s.employeeCode, month, lang);
      const link = `${window.location.origin}/p#${token}.${lang}`;
      const url = `https://wa.me/${phone}?text=${encodeURIComponent(shareMessage(s.name, month, data.factory.name, link, lang))}`;
      setData((d) => d && { ...d, links: { ...d.links, [s.employeeCode]: 'sent' } });
      if (tab) tab.location.href = url;
      else setChat({ employeeCode: s.employeeCode, url });
    } catch (err) {
      tab?.close();
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const stop = async (s: Payslip) => {
    if (!confirm(`Stop the link sent to ${s.name}? It will not open the payslip again. You can send a new one.`)) return;
    setSending(true);
    try {
      await stopPayslipLink(s.employeeCode, month);
      setData((d) => {
        if (!d) return d;
        const { [s.employeeCode]: _stopped, ...links } = d.links;
        return { ...d, links };
      });
      setChat(null);
      toast.success('The link is stopped');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <PageShell
      title="Payslips"
      heading={(
        <header className="ps-bar">
          <div>
            <Link to="/reports?tab=payroll" className="ps-back"><ChevronLeft size={15} aria-hidden="true" />Salary</Link>
            <h1>Payslips</h1>
          </div>
          <div className="ps-tools">
            <input type="month" className="fams-input w-auto" aria-label="Month" value={month} max={lastMonth(new Date(Date.now() + 31 * 86_400_000))}
              onChange={(e) => { if (e.target.value) { setPicked(''); setParams({ month: e.target.value }, { replace: true }); } }} />
            <div className="ps-lang" role="group" aria-label="Payslip language" data-lang={lang}>
              <button type="button" aria-pressed={lang === 'en'} onClick={() => choose('en')}>English</button>
              <button type="button" aria-pressed={lang === 'hi'} onClick={() => choose('hi')} lang="hi">हिन्दी</button>
            </div>
            {slips.length > 0 && <button type="button" className="fams-btn fams-btn-primary" onClick={() => print(slips)}><Printer size={15} aria-hidden="true" />Print all {slips.length}</button>}
          </div>
        </header>
      )}
    >
      {error && <EmptyState title="Payslips did not load" description={error} />}
      {!data && !error && <div className="ps-desk" aria-busy="true"><div className="ps-list ps-wait" /><div className="ps-sheet ps-wait"><span className="sr-only">Loading payslips</span></div></div>}
      {data && !data.closed && (
        <EmptyState title={`${monthName(month, 'en')} is not closed yet`} description="Payslips are made from a finalized month, so they never change after you hand them out. Check the hours, then finalize the month on the Salary page." action={{ label: 'Open Salary', to: '/reports?tab=payroll' }} />
      )}
      {data?.closed && !data.frozen && (
        <EmptyState title={`No payslips for ${monthName(month, 'en')}`} description="This month was finalized before FAMS saved the pay with it, so the amounts could change after you hand them out. Check the pay on the Salary page against what you paid. If it is right, unfinalize the month and finalize it again." action={{ label: 'Open Salary', to: '/reports?tab=payroll' }} />
      )}
      {data?.closed && data.frozen && slips.length === 0 && !data.held.length && <EmptyState title="No one was paid this month" description={`No worker has pay or leave in ${monthName(month, 'en')}.`} />}

      {data?.closed && (
        <>
          {data.held.length > 0 && <p className="fams-alert fams-alert-warning mb-4" role="alert">No payslip was made for {data.held.join(', ')}. The lines did not add up to the month’s total. Please use “Report a problem”.</p>}
          {slips.length > 0 && (editing || !data.factory.name) && isAdmin && (
            <FactoryForm data={data} onSaved={(factory) => { setData({ ...data, factory }); setEditing(false); }} onCancel={data.factory.name ? () => setEditing(false) : undefined} />
          )}
          {slips.length > 0 && (
            <div className="ps-desk">
              <nav className="ps-list" aria-label="Workers">
                <label className="ps-find"><Search size={15} aria-hidden="true" /><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a worker" aria-label="Find a worker" /></label>
                <ul ref={list}>
                  {shown.map((s) => (
                    <li key={s.employeeCode}>
                      <button type="button" aria-current={s === slip ? 'true' : undefined} onClick={() => setPicked(s.employeeCode)}>
                        <span><strong>{s.name}</strong><small>{s.employeeCode}{data.links[s.employeeCode] && <em>{data.links[s.employeeCode] === 'opened' ? 'Seen by worker' : 'Link made'}</em>}</small></span><b>{money(s.toPay)}</b>
                      </button>
                    </li>
                  ))}
                </ul>
                {shown.length === 0 && <p className="ps-none">No worker matches “{find}”.</p>}
              </nav>
              {slip && (
                <div className="ps-preview">
                  <div className="ps-one">
                    {isAdmin && !editing && <button type="button" className="fams-btn fams-btn-outline" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />Factory name</button>}
                    {data.links[slip.employeeCode] && <button type="button" className="fams-btn fams-btn-outline" disabled={sending} onClick={() => void stop(slip)}><Link2Off size={15} aria-hidden="true" />Stop this link</button>}
                    <button type="button" className="fams-btn fams-btn-outline" onClick={() => print([slip])}><Printer size={15} aria-hidden="true" />Print or save PDF</button>
                    <button type="button" className="fams-btn fams-btn-primary" disabled={sending} onClick={() => void send(slip)}><MessageCircle size={15} aria-hidden="true" />{sending ? 'Making the link…' : data.links[slip.employeeCode] ? 'Send again' : 'Send on WhatsApp'}</button>
                    {chat?.employeeCode === slip.employeeCode && <a className="ps-chat" href={chat.url} target="_blank" rel="noreferrer" onClick={() => setChat(null)}>The link is ready. Open WhatsApp</a>}
                  </div>
                  {/* A new key lays a new sheet on the desk */}
                  <div className="ps-paper" key={`${slip.employeeCode}-${lang}`}><PayslipSheet slip={slip} data={data} lang={lang} /></div>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {sheets}
    </PageShell>
  );
}

function FactoryForm({ data, onSaved, onCancel }: { data: PayslipMonth; onSaved: (f: PayslipMonth['factory']) => void; onCancel?: () => void }) {
  const [name, setName] = useState(data.factory.name);
  const [address, setAddress] = useState(data.factory.address);
  const [busy, setBusy] = useState(false);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      onSaved(await saveFactory({ name, address }));
      toast.success('Saved for every payslip');
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="ps-factory" onSubmit={save}>
      <label>Factory name<input className="fams-input" value={name} maxLength={80} required autoFocus onChange={(e) => setName(e.target.value)} /></label>
      <label>Address, if you want it printed<input className="fams-input" value={address} maxLength={160} onChange={(e) => setAddress(e.target.value)} /></label>
      <div><button type="submit" className="fams-btn fams-btn-primary" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button>
        {onCancel && <button type="button" className="fams-btn fams-btn-outline" onClick={onCancel}>Cancel</button>}</div>
    </form>
  );
}
