import { Link } from 'react-router';
import { Check, Circle } from 'lucide-react';
import type { DashboardData } from '../../api/client';
import { DataPanel } from './layout/PageShell';

/** What a new company still has to do. Gone once everything is done. */
export function SetupChecklist({ setup }: { setup?: DashboardData['setup'] }) {
  if (!setup || (setup.hasWorkers && setup.hasFaces && setup.hasScans)) return null;
  const items = [
    { done: setup.hasWorkers, text: 'Add your workers, with their shift and daily wage', to: '/workers' },
    { done: setup.hasFaces, text: "Register each worker's face", to: '/workers' },
    { done: setup.hasScans, text: 'On the tablet, open the kiosk, sign in with this account and take the first scan', to: '/kiosk' },
  ];
  return (
    <DataPanel id="setup-checklist" title="Get your factory ready">
      <ul className="p-4 space-y-3">
        {items.map((item) => (
          <li key={item.text} className="flex items-start gap-3 text-[13px]">
            {item.done
              ? <Check className="w-4 h-4 mt-0.5 shrink-0 text-[var(--success)]" aria-label="Done" />
              : <Circle className="w-4 h-4 mt-0.5 shrink-0 text-[var(--muted)]" aria-label="To do" />}
            {item.done
              ? <span className="text-[var(--muted)] line-through">{item.text}</span>
              : <Link to={item.to} className="text-[var(--accent)] hover:underline">{item.text}</Link>}
          </li>
        ))}
      </ul>
    </DataPanel>
  );
}
