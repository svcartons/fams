/**
 * The festival question after a check-in. The punch is already saved by then: if anything here
 * fails, the kiosk carries on as if there were no question.
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import { getFestivalQuestion, type FestivalQuestionData } from './api';
import type { KioskStatus } from './rules';

export type FestivalAsk = Extract<FestivalQuestionData, { plan: { id: string } }> & { employeeCode: string };

export type FestivalQuestionOptions = {
  statusRef: MutableRefObject<KioskStatus>;
  lastActivityRef: MutableRefObject<number>;
  setStatus(s: KioskStatus): void;
  setMessage(m: string): void;
  resumeAfter(ms: number): void;
};

export function useFestivalQuestion(opts: FestivalQuestionOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const askRef = useRef(0);
  const [question, setQuestion] = useState<FestivalAsk | null>(null);

  const show = useCallback((status: KioskStatus) => {
    optsRef.current.lastActivityRef.current = Date.now();
    optsRef.current.statusRef.current = status; // at once, so timers and the scan loop see it
    optsRef.current.setStatus(status);
  }, []);

  const open = useCallback(() => show('question'), [show]);

  const checkedIn = useCallback(
    async (employeeCode: string) => {
      const ask = ++askRef.current;
      setQuestion(null);
      try {
        const q = await getFestivalQuestion(employeeCode);
        // A slow reply must not open over the next worker, or over a sleeping screen
        if (ask !== askRef.current || !q.plan || optsRef.current.statusRef.current !== 'success') return;
        setQuestion({ ...q, employeeCode });
        if (!q.answer) open();
      } catch (err) {
        console.warn('[Kiosk] No festival question', err);
      }
    },
    [open]
  );

  /** With a message, thank the worker first; without one, straight back to the camera. */
  const done = useCallback(
    (message?: string) => {
      setQuestion(null);
      optsRef.current.setMessage(message ?? 'Face the camera');
      show(message ? 'success' : 'scanning');
      if (message) optsRef.current.resumeAfter(2500);
    },
    [show]
  );

  return { question, answered: !!question?.answer, checkedIn, open, done };
}
