/**
 * What a worker sees from a WhatsApp link: four digits, then their own payslip. No sign-in.
 * The secret part of the link is after the #, which a browser never sends, so it stays out of every log.
 */
import { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { openShared, SharedError, type Shared } from './api';
import { PayslipSheet } from './PayslipSheet';
import { usePrint } from './usePrint';
import { SHARED_WORDS, WORDS, type Lang } from './text';
import './payslips.css';

export function SharedPayslip() {
  const [token, asked] = window.location.hash.slice(1).split('.');
  const [lang, setLang] = useState<Lang>(asked === 'hi' ? 'hi' : 'en');
  const [digits, setDigits] = useState('');
  const [data, setData] = useState<Shared | null>(null);
  const [problem, setProblem] = useState<{ code: string; left?: number } | null>(token ? null : { code: 'GONE' });
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const { print, sheets } = usePrint(data, lang);
  const t = SHARED_WORDS[lang];

  useEffect(() => {
    const title = document.title;
    document.title = WORDS[lang].payslip;
    return () => { document.title = title; };
  }, [lang]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      setData(await openShared(token, digits));
    } catch (err) {
      setProblem(err instanceof SharedError ? { code: err.code, left: err.left } : { code: 'FAILED' });
      setDigits('');
      box.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const language = (
    <div className="ps-lang" role="group" aria-label="Language" data-lang={lang}>
      <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
      <button type="button" aria-pressed={lang === 'hi'} onClick={() => setLang('hi')} lang="hi">हिन्दी</button>
    </div>
  );

  if (data) {
    return (
      <main className="ps-shared" lang={lang === 'hi' ? 'hi' : 'en-IN'}>
        <div className="ps-shared-bar">{language}<button type="button" className="fams-btn fams-btn-outline" onClick={() => print([data.payslip])}><Printer size={15} aria-hidden="true" />{t.save}</button></div>
        <div className="ps-preview"><div className="ps-paper" key={lang}><PayslipSheet slip={data.payslip} data={data} lang={lang} /></div></div>
        {sheets}
      </main>
    );
  }

  const gone = problem?.code === 'GONE';
  return (
    <main className="ps-shared ps-gate" lang={lang === 'hi' ? 'hi' : 'en-IN'}>
      <div className="ps-gate-card">
        <img src="/images/fams-logo.png" alt="FAMS" width={118} height={30} />
        <h1>{gone ? t.gone : t.title}</h1>
        {gone ? <p>{t.goneHelp}</p> : (
          <form onSubmit={submit}>
            <label htmlFor="ps-digits">{t.ask}</label>
            <input
              id="ps-digits" ref={box} className={`ps-digits${problem?.code === 'WRONG' ? ' is-wrong' : ''}`} key={problem?.left ?? 'first'}
              inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" maxLength={4} required autoFocus value={digits}
              aria-describedby={problem ? 'ps-problem' : undefined} onChange={(e) => setDigits(e.target.value.replace(/\D/g, ''))}
            />
            {problem && <p id="ps-problem" role="alert">{problem.code === 'WRONG' ? t.wrong(problem.left ?? 0) : problem.code === 'WAIT' ? t.wait : problem.code === 'REOPENED' ? t.reopened : t.failed}</p>}
            <button type="submit" className="fams-btn fams-btn-primary" disabled={busy || digits.length !== 4}>{busy ? t.opening : t.open}</button>
          </form>
        )}
        {language}
      </div>
    </main>
  );
}
