/** What the worker was shown and said, with the photo while it is kept. */
import { useEffect, useRef, useState } from 'react';
import { getAdvanceAnswer, type Advance, type AdvanceAnswerRecord } from '../../api/client';
import { AGREE_TEXT, cutText, money, type AgreeLang } from './agree';
import './agree.css';

export const answeredAt = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function AnswerRecord({ advance, sym, onClose }: { advance: Advance; sym: string; onClose(): void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [record, setRecord] = useState<AdvanceAnswerRecord | null>(null);
  const [failed, setFailed] = useState('');

  useEffect(() => {
    dialogRef.current?.showModal();
    getAdvanceAnswer(advance.id).then(setRecord).catch((err) => setFailed(err.message));
  }, [advance.id]);

  return (
    <dialog ref={dialogRef} className="fams-answer" aria-label={`${advance.name}'s answer`} onClose={onClose}>
      <h2>{advance.name} {advance.answer?.agreed ? 'agreed' : 'said this is wrong'}</h2>
      {failed && <p role="alert">{failed}</p>}
      {!record && !failed && <p>Loading…</p>}
      {record && (
        <>
          {record.image ? <img src={record.image} alt={`${advance.name} when answering`} /> : <p className="fams-answer-nophoto">The photo has been deleted.</p>}
          <dl>
            <div><dt>Answered</dt><dd>{answeredAt(record.at)}</dd></div>
            <div><dt>Advance shown</dt><dd>{money(record.amount, sym)}</dd></div>
            <div><dt>Take back shown</dt><dd>{record.monthlyDeduction ? `${money(record.monthlyDeduction, sym)} a month` : 'All at once'}, from {record.takeFrom === 'ot' ? 'OT pay' : 'normal salary'}</dd></div>
            {record.cut && <div><dt>All advances together</dt><dd>{cutText(record.cut, AGREE_TEXT.en, sym)}</dd></div>}
            <div><dt>Total left to repay</dt><dd>{money(record.totalOwed, sym)}</dd></div>
            <div><dt>Language</dt><dd>{AGREE_TEXT[record.language as AgreeLang]?.label ?? record.language}</dd></div>
            <div><dt>Blink check</dt><dd>{record.liveCheck ? 'Passed' : 'Turned off in Settings'}</dd></div>
          </dl>
        </>
      )}
      <form method="dialog"><button className="fams-btn fams-btn-outline">Close</button></form>
    </dialog>
  );
}
