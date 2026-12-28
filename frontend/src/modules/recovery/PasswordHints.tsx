import { Check, Circle, X } from 'lucide-react';
import { passwordHints } from './hints';
import './hints.css';

const ICON = { good: Check, bad: X, waiting: Circle };

/** Answers as each letter is typed: nothing is sent anywhere. */
export function PasswordHints(props: Parameters<typeof passwordHints>[0]) {
  return (
    <ul className="fams-hints" aria-live="polite">
      {passwordHints(props).map((h, i) => {
        const Icon = ICON[h.state];
        return <li key={i} data-state={h.state}><Icon size={14} aria-hidden="true" /><span>{h.text}</span></li>;
      })}
    </ul>
  );
}
