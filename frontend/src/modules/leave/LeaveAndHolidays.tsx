import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageShell } from '../../app/components/layout/PageShell';
import { SlidingTabs } from '../../app/components/ui/SlidingTabs';
import { TabPane } from '../../app/components/ui/TabPane';
import { useAuth } from '../../app/hooks/useAuth';
import { FestivalPlan } from '../festival';
import { LeavePage } from './LeavePage';
import './leave.css';

const TABS = [
  { id: 'leave', label: 'Leave and holidays' },
  { id: 'festival', label: 'Festival plan' },
] as const;

/** Who is away and when: leave and holidays for everyone here, and the festival plan for admins. */
export function LeaveAndHolidays() {
  const [params, setParams] = useSearchParams();
  const { isAdmin } = useAuth();
  // The open tab puts its own button here, so the heading and the tabs never move
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const tab = isAdmin && params.get('tab') === 'festival' ? 'festival' : 'leave';
  return (
    <PageShell title="Leave and holidays" description="Who will be away, and when. Paid days are added to the month’s pay.">
      <div className="fams-lv-bar fams-no-print">
        {isAdmin && <SlidingTabs name="Leave and holidays" tabs={TABS} active={tab} onPick={(id) => setParams(id === 'leave' ? {} : { tab: id })} />}
        <div ref={setActions} />
      </div>
      <TabPane active={tab === 'leave'} preload><LeavePage active={tab === 'leave'} actions={actions} /></TabPane>
      {isAdmin && <TabPane active={tab === 'festival'} preload><FestivalPlan active={tab === 'festival'} actions={actions} /></TabPane>}
    </PageShell>
  );
}
