/** One A4 payslip, in the layout the owner approved (docs/payslip-design). Letters carry the meaning, so it reads the same in black and white. */
import type { Payslip, PayslipLine, PayslipMonth } from './api';
import { clock, inWords, money, period, weekdayOf, WORDS, type Lang, type Mark } from './text';

const TINT: Partial<Record<Mark, string>> = { W: 'is-off', L: 'is-leave', h: 'is-leave', U: 'is-leave', H: 'is-holiday' };

export function PayslipSheet({ slip, data, lang }: { slip: Payslip; data: PayslipMonth; lang: Lang }) {
  const t = WORDS[lang];
  const lines = slip.earned.length + slip.taken.length;
  const used = (Object.keys(t.marks) as Mark[]).filter((m) => slip.days.includes(m));
  const quantity = (l: PayslipLine) => [l.days != null && t.days(l.days), l.hours != null && t.hours(l.hours)].filter(Boolean).join(', ');
  const label = (l: PayslipLine) => {
    const more = l.reason ?? (l.kind === 'holiday' && data.holidays.length === 1 ? data.holidays[0].name : '');
    // "Bonus, Diwali bonus" says it twice
    if (more.toLowerCase().includes(t.lines[l.kind].toLowerCase())) return more;
    return more ? `${t.lines[l.kind]}, ${more}` : t.lines[l.kind];
  };

  return (
    <article className={`ps-sheet${lines > 8 ? ' ps-full ps-packed' : lines > 5 ? ' ps-full' : ''}`} lang={lang === 'hi' ? 'hi' : 'en-IN'} aria-label={`${t.payslip}, ${slip.name}`}>
      <header className="ps-head">
        <div><h2>{data.factory.name || 'Your factory name'}</h2>{data.factory.address && <p className="ps-muted">{data.factory.address}</p>}</div>
        <div><h3>{t.payslip}</h3><p className="ps-muted">{period(data.month, lang)}</p></div>
      </header>

      <section className="ps-who">
        <div>
          <h4>{slip.name}</h4>
          <dl>
            <dt>{t.workerNumber}</dt><dd>{slip.employeeCode}</dd>
            {slip.department && <><dt>{t.department}</dt><dd>{slip.department}</dd></>}
            {slip.shift && <><dt>{t.shift}</dt><dd>{clock(slip.shift.start)} {t.to} {clock(slip.shift.end)}</dd></>}
          </dl>
        </div>
        <div className="ps-pay"><span className="ps-sub">{t.toPay}</span><b>{money(slip.toPay)}</b><p>{inWords(slip.toPay, lang)}</p></div>
      </section>

      <section>
        <h4 className="ps-sub">{t.attendance}</h4>
        <ol className="ps-days" style={{ '--first': weekdayOf(data.month, 1) + 1, '--days': slip.days.length } as React.CSSProperties}>
          {slip.days.map((mark, i) => (
            <li key={i} className={mark ? TINT[mark] : undefined} style={{ '--i': i } as React.CSSProperties}>
              <small>{t.weekdays[weekdayOf(data.month, i + 1)]}</small><span>{i + 1}</span>
              <b aria-label={mark ? t.marks[mark][1] : undefined}>{mark ? t.marks[mark][0] : '\u00a0'}</b>
            </li>
          ))}
        </ol>
        <p className="ps-key">{used.map((m) => <span key={m}><b>{t.marks[m][0]}</b> {t.marks[m][1]}</span>)}</p>
      </section>

      <table>
        <thead><tr><th scope="col">{t.earned}</th><th scope="col">{t.quantity}</th><th scope="col">{t.rate}</th><th scope="col">{t.amount}</th></tr></thead>
        <tbody>
          {slip.earned.map((l, i) => <tr key={i}><th scope="row">{label(l)}</th><td>{quantity(l)}</td><td>{l.rate != null && money(l.rate)}</td><td>{money(l.amount)}</td></tr>)}
          <tr className="ps-total"><th scope="row" colSpan={3}>{t.totalEarned}</th><td>{money(slip.totalEarned)}</td></tr>
          {slip.taken.length > 0 && <>
            <tr className="ps-gap"><th scope="rowgroup" colSpan={4}>{t.takenOff}</th></tr>
            {slip.taken.map((l, i) => <tr key={i}><th scope="row" colSpan={3}>{label(l)}</th><td>{money(l.amount)}</td></tr>)}
            <tr className="ps-total"><th scope="row" colSpan={3}>{t.totalTaken}</th><td>{money(slip.totalTaken)}</td></tr>
          </>}
          <tr className="ps-net"><th scope="row" colSpan={3}>{t.toPay}</th><td>{money(slip.toPay)}</td></tr>
        </tbody>
      </table>

      {(slip.advance || slip.leave) && (
        <section className="ps-left">
          {slip.advance && <div><h4 className="ps-sub">{t.advance}</h4><dl><div><dt>{t.owedBefore}</dt><dd>{money(slip.advance.before)}</dd></div><div><dt>{t.stillOwed}</dt><dd>{money(slip.advance.left)}</dd></div></dl></div>}
          {slip.leave && <div><h4 className="ps-sub">{t.leave}</h4><dl><div><dt>{t.usedThisMonth}</dt><dd>{t.days(slip.leave.used)}</dd></div><div><dt>{t.leftThisYear}</dt><dd>{t.days(slip.leave.left)}</dd></div></dl></div>}
        </section>
      )}

      <div className="ps-sign"><p>{t.signWorker}</p><p>{t.signFactory}</p></div>
      <footer className="ps-foot"><span>{t.wrong}</span><span>{t.madeWith}</span></footer>
    </article>
  );
}
