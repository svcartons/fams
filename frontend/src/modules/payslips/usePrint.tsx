/** Prints payslips on their own: the sheets are drawn beside the app, and the app is hidden while printing. */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Payslip, SheetData } from './api';
import { PayslipSheet } from './PayslipSheet';
import type { Lang } from './text';

export function usePrint(data: SheetData | null, lang: Lang) {
  const [printing, print] = useState<Payslip[] | null>(null);
  const month = data?.month;
  useEffect(() => {
    if (!printing) return;
    const title = document.title;
    // The browser offers this as the PDF's name
    document.title = printing.length === 1 ? `Payslip ${printing[0].employeeCode} ${printing[0].name} ${month}` : `Payslips ${month}`;
    document.documentElement.classList.add('ps-printing');
    const done = () => print(null);
    window.addEventListener('afterprint', done);
    let stopped = false;
    void document.fonts.ready.then(() => requestAnimationFrame(() => { if (!stopped) window.print(); }));
    return () => {
      stopped = true;
      window.removeEventListener('afterprint', done);
      document.documentElement.classList.remove('ps-printing');
      document.title = title;
    };
  }, [printing, month]);
  const sheets = printing && data ? createPortal(<div className="ps-print">{printing.map((s) => <PayslipSheet key={s.employeeCode} slip={s} data={data} lang={lang} />)}</div>, document.body) : null;
  return { print, sheets };
}
