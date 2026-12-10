import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { reportProblem } from '../utils/report';

export function ReportProblem({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    const sent = await reportProblem(text.trim());
    setSending(false);
    if (!sent) return toast.error('Could not send. Check your connection and try again.');
    toast.success('Report sent. Thank you.');
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/40" role="dialog" aria-modal="true" aria-label="Report a problem" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form onSubmit={send} className="w-full max-w-md rounded-lg bg-[var(--surface)] border border-[var(--border)] p-4">
        <p className="text-[15px] font-semibold text-[var(--text)]">Report a problem</p>
        <p className="text-[12px] text-[var(--muted)] mb-3">Say what you were doing and what went wrong. Do not type passwords.</p>
        <textarea className="fams-input w-full" style={{ minHeight: 110 }} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} aria-label="What went wrong" autoFocus required />
        <div className="flex justify-end gap-2 mt-3">
          <button type="button" className="fams-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="fams-btn fams-btn-primary" disabled={sending || !text.trim()}>{sending ? 'Sending…' : 'Send'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
