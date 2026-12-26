import { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router';
import { RefreshCw, Download } from 'lucide-react';
import {
  getDashboard,
  getLiveStatus,
  type LiveWorker,
} from '../../api/client';
import { PageShell, DataPanel, ErrorState, EmptyState } from './layout/PageShell';
import { SetupChecklist } from './SetupChecklist';
import { StatusBadge, shownStatus } from './StatusBadge';
import { Avatar, Person } from './ui/PersonAvatar';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { downloadCsv } from './ui/csv';
import { PrintButton } from './ui/PrintButton';
import { connectSocket, subscribeSocket, subscribeSocketConnection } from '../utils/socket';
import { useAuth } from '../hooks/useAuth';
import { recall, remember } from '../utils/lastSeen';

type DashboardData = Awaited<ReturnType<typeof getDashboard>>;
type StatusFilter = 'all' | LiveWorker['status'] | 'not-in-yet' | 'off' | 'on-break' | 'missed-punch';

type WorkerFlag = { kind: 'danger' | 'warning'; label: string };

function getWorkerFlags(worker: LiveWorker, missedPunchIds: Set<string>): WorkerFlag[] {
  const flags: WorkerFlag[] = [];
  if (shownStatus(worker) === 'absent') {
    flags.push({ kind: 'danger', label: 'Absent' });
  }
  if (missedPunchIds.has(worker.id)) {
    flags.push({ kind: 'warning', label: 'Missed punch' });
  }
  if (worker.durationMins > 20 && worker.status.includes('break')) {
    flags.push({ kind: 'warning', label: 'Long break' });
  }
  if (worker.late) {
    flags.push({ kind: 'warning', label: `Late ${worker.lateMinutes}m` });
  }
  if (worker.leftEarly) {
    flags.push({ kind: 'warning', label: `Left early ${worker.earlyMinutes}m` });
  }
  return flags;
}

function pickActiveShift(shifts: DashboardData['shifts']) {
  if (!shifts?.length) return null;
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const parseMinutes = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
  };

  const active = shifts.find(shift => {
    const start = parseMinutes(shift.startTime);
    const end = parseMinutes(shift.endTime);
    if (end >= start) return currentMinutes >= start && currentMinutes <= end;
    return currentMinutes >= start || currentMinutes <= end;
  });

  return active ?? shifts[0];
}

function exportRosterCsv(workers: LiveWorker[], missedPunchIds: Set<string>) {
  downloadCsv(
    `fams-roster-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Employee ID', 'Name', 'Department', 'Status', 'Last Event', 'Duration', 'Flags'],
    workers.map(w => {
      const flags = getWorkerFlags(w, missedPunchIds).map(f => f.label).join('; ');
      const lastEvent = w.lastEvent
        ? new Date(w.lastEvent).toLocaleString('en-IN', { hour12: false })
        : '';
      return [w.id, w.name, w.department, shownStatus(w), lastEvent, w.duration, flags];
    }),
  );
}

export function Today() {
  const { user, isAdmin, isAuthenticated, authReady } = useAuth();
  const userId = user?.id ?? '';
  // After a reload: the last figures at once, with the time they are from, until fresh ones arrive
  const [last] = useState(() => recall<{ dash: DashboardData; live: LiveWorker[] }>('today', userId));
  const [dashboard, setDashboard] = useState<DashboardData | null>(last?.value.dash ?? null);
  const [workers, setWorkers] = useState<LiveWorker[]>(last?.value.live ?? []);
  const pendingCorrections = dashboard?.pendingCorrections ?? 0;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(last?.at ?? null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const fetchAll = useCallback(async () => {
    try {
      const dash = await getDashboard();
      const live = dash.people ?? await getLiveStatus();
      setDashboard(dash);
      setWorkers(live);
      remember('today', userId, { dash, live });
      setLastUpdatedAt(new Date());
      setError(null);
    } catch (err: any) {
      const message = err.message ?? 'Failed to load today\'s data';
      setError(message);
      // Stop hammering the API when rate-limited
      if (String(message).toLowerCase().includes('rate limit') || err.status === 429) {
        return 'rate-limited' as const;
      }
    } finally {
      setLoading(false);
    }
    return 'ok' as const;
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let delayMs = 60_000;

    const tick = async () => {
      if (cancelled) return;
      const result = await fetchAll();
      if (cancelled) return;
      if (result === 'rate-limited') {
        delayMs = Math.min(delayMs * 2, 5 * 60_000);
      } else {
        delayMs = 60_000;
      }
      timeoutId = setTimeout(tick, delayMs);
    };

    void tick();
    const onVis = () => {
      if (!document.hidden && !cancelled) void fetchAll();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [fetchAll]);

  useEffect(() => {
    if (!authReady || !isAuthenticated) {
      setConnected(false);
      return;
    }

    const unsubscribeConnection = subscribeSocketConnection(setConnected);
    const unsubscribeWorkerScanned = subscribeSocket('worker_scanned', () => void fetchAll());
    const unsubscribeSyncComplete = subscribeSocket('bulk_sync_complete', () => void fetchAll());
    connectSocket();

    return () => {
      unsubscribeConnection();
      unsubscribeWorkerScanned();
      unsubscribeSyncComplete();
    };
  }, [authReady, fetchAll, isAuthenticated]);

  const scrollToRoster = () => {
    document.getElementById('workforce-roster')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const kpi = dashboard?.kpi;
  const alerts = dashboard?.alerts ?? [];
  const activeShift = pickActiveShift(dashboard?.shifts ?? []);
  const missedPunchIds = useMemo(
    () => new Set((dashboard?.missedPunchWorkers ?? []).map(w => w.employeeCode)),
    [dashboard?.missedPunchWorkers],
  );

  const exceptions = useMemo(() => {
    const items: { id: string; type: 'danger' | 'warning'; text: string; action?: () => void }[] = [];

    const notInYet = workers.filter(w => w.notInYet);
    if (notInYet.length > 0) {
      items.push({
        id: 'not-in-yet',
        type: 'warning',
        text: `${notInYet.length} worker${notInYet.length > 1 ? 's' : ''} not in yet`,
        action: () => setStatusFilter('not-in-yet'),
      });
    }

    const absent = workers.filter(w => shownStatus(w) === 'absent');
    if (absent.length > 0) {
      items.push({
        id: 'absent',
        type: 'danger',
        text: `${absent.length} worker${absent.length > 1 ? 's' : ''} with no punch today`,
        action: () => setStatusFilter('absent'),
      });
    }

    const missedPunch = dashboard?.missedPunchWorkers ?? [];
    if (missedPunch.length > 0) {
      items.push({
        id: 'missed-punch',
        type: 'warning',
        text: `${missedPunch.length} worker${missedPunch.length > 1 ? 's' : ''} missed punch out`,
        action: () => setStatusFilter('missed-punch'),
      });
      missedPunch.slice(0, 3).forEach(w => {
        items.push({
          id: `missed-${w.employeeCode}`,
          type: 'warning',
          text: `${w.name} — missed punch out`,
          action: () => {
            setSearch(w.name);
            setStatusFilter('missed-punch');
          },
        });
      });
    }

    const longBreaks = workers.filter(w => w.durationMins > 20 && w.status.includes('break'));
    longBreaks.slice(0, 5).forEach(w => {
      items.push({
        id: `break-${w.id}`,
        type: 'warning',
        text: `${w.name} — break ${w.duration}`,
        action: () => {
          setSearch(w.name);
          setStatusFilter(w.status);
        },
      });
    });

    if (pendingCorrections > 0) {
      items.push({
        id: 'corrections',
        type: 'warning',
        text: `${pendingCorrections} correction${pendingCorrections > 1 ? 's' : ''} awaiting approval`,
      });
    }

    // The server sends some of the same things as alerts; say each one once
    const alreadySaid = [
      missedPunch.length > 0 && /missed punch out/,
      longBreaks.length > 0 && /on break >/,
      pendingCorrections > 0 && /correction\(s\) pending/,
    ].filter((r): r is RegExp => Boolean(r));
    alerts.filter(a => !alreadySaid.some(r => r.test(a.message))).forEach((a, i) => {
      items.push({ id: `alert-${i}`, type: a.type === 'warning' ? 'warning' : 'danger', text: a.message });
    });

    return items;
  }, [workers, pendingCorrections, alerts, dashboard?.missedPunchWorkers]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return workers.filter(w => {
      const match = w.name.toLowerCase().includes(q) || w.id.toLowerCase().includes(q) || w.department.toLowerCase().includes(q);
      const statusMatch = statusFilter === 'all'
        || (statusFilter === 'on-break' ? w.status.includes('break') : statusFilter === 'missed-punch' ? missedPunchIds.has(w.id) : statusFilter === 'off' ? !!w.off : shownStatus(w) === statusFilter);
      return match && statusMatch;
    });
  }, [workers, search, statusFilter, missedPunchIds]);

  const rosterColumns: DataTableColumn<LiveWorker>[] = useMemo(() => [
    {
      id: 'worker',
      header: 'Worker',
      sortable: true,
      sortValue: row => row.name,
      render: row => (
        <Person name={row.name} detail={`${row.id} · ${row.department}`} />
      ),
    },
    {
      id: 'since',
      header: 'Since',
      sortable: true,
      sortValue: row => row.lastEvent ?? '',
      className: 'fams-col-since',
      cellClassName: 'fams-col-since',
      render: row => (
        <span className="text-[var(--muted)]">
          {row.lastEvent ? new Date(row.lastEvent).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—'}
        </span>
      ),
    },
    {
      id: 'duration',
      header: 'Duration',
      sortable: true,
      sortValue: row => row.durationMins,
      className: 'fams-col-duration',
      cellClassName: 'fams-col-duration',
      render: row => (
        <span className={row.durationMins > 20 && row.status.includes('break') ? 'text-[var(--danger)] font-medium' : 'text-[var(--muted)]'}>
          {row.duration}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      sortValue: row => shownStatus(row),
      className: '!text-right',
      cellClassName: 'text-right',
      render: row => {
        // "Absent" is already the status chip
        const flags = getWorkerFlags(row, missedPunchIds).filter(f => f.label !== 'Absent');
        return (
          <div className="flex flex-wrap justify-end gap-1.5">
            {flags.map(f => (
              <span key={f.label} className="fams-chip is-late">{f.label}</span>
            ))}
            <StatusBadge status={shownStatus(row)} />
          </div>
        );
      },
    },
  ], [missedPunchIds]);

  const dateLabel = kpi?.workDate
    ? new Date(`${kpi.workDate}T12:00:00`).toLocaleDateString('en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      })
    : new Date().toLocaleDateString('en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      });

  if (error) {
    return <ErrorState message={error} onRetry={fetchAll} />;
  }

  // On leave or a holiday, so not expected today
  const offCount = workers.filter(w => w.off).length;
  const expected = kpi ? Math.max(0, kpi.total - offCount) : 0;
  const presentPct = kpi && expected > 0
    ? ((kpi.present / expected) * 100).toFixed(1)
    : '—';

  const notInYetCount = workers.filter(w => w.notInYet).length;
  const absentCount = workers.filter(w => shownStatus(w) === 'absent').length;

  const statFilters: { label: string; value: StatusFilter; count: string | number; accent?: string }[] = [
    { label: 'Expected', value: 'all', count: kpi ? expected : '—' },
    { label: 'Present', value: 'checked-in', count: kpi?.present ?? '—' },
    ...(notInYetCount > 0 ? [{ label: 'Not in yet', value: 'not-in-yet' as const, count: notInYetCount, accent: 'var(--warning)' }] : []),
    ...(absentCount > 0 || notInYetCount === 0 ? [{ label: 'Absent', value: 'absent' as const, count: kpi ? absentCount : '—', accent: absentCount ? 'var(--danger)' : undefined }] : []),
    ...(offCount > 0 ? [{ label: 'On leave or holiday', value: 'off' as const, count: offCount }] : []),
    { label: 'On break', value: 'on-break', count: kpi?.onBreak ?? '—' },
    { label: 'Attendance', value: 'all', count: `${presentPct}%` },
  ];

  const shiftVariance = activeShift ? activeShift.present - activeShift.capacity : null;

  return (
    <PageShell
      className="fams-today"
      title="Today"
      printTitle="FAMS — Today"
      heading={null}
    >
      {isAdmin && <SetupChecklist setup={dashboard?.setup} />}

      <div className="fams-today-grid">
        <section id="workforce-roster" className="fams-window" data-tour="worker-table">
          <header className="fams-window-bar">
            <h1>Today</h1>
            <p>· {dateLabel}</p>
            <div className="fams-window-actions fams-no-print">
              <PrintButton />
              <button
                type="button"
                onClick={() => exportRosterCsv(filtered, missedPunchIds)}
                disabled={filtered.length === 0}
                className="fams-btn fams-btn-outline"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>
              <button type="button" onClick={fetchAll} disabled={loading} data-tour="btn-refresh" className="fams-btn fams-btn-primary">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </header>

          <div className="fams-summary" data-tour="kpi-grid">
            {statFilters.map(s => {
              const content = (
                <>
                  <b style={s.accent ? { color: s.accent } : undefined}>{s.count}</b> {s.label.toLowerCase()}
                </>
              );
              if (s.label === 'Attendance' || s.label === 'Expected') return <span key={s.label}>{content}</span>;
              return (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={statusFilter === s.value}
                  onClick={() => setStatusFilter(prev => (prev === s.value ? 'all' : s.value))}
                >
                  {content}
                </button>
              );
            })}
          </div>

        <DataTable
          columns={rosterColumns}
          data={filtered}
          rowKey={row => row.id}
          loading={loading && workers.length === 0}
          emptyTitle="No workers match filters"
          emptyDescription={statusFilter !== 'all' || search ? 'Clear filters to see the full roster.' : undefined}
          search={{
            value: search,
            onChange: setSearch,
            placeholder: 'Search name, ID, department…',
            'data-tour': 'input-search',
          }}
          toolbar={
            <>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as StatusFilter)}
                data-tour="filter-bar"
                className="fams-input w-full sm:w-auto sm:min-w-[140px]"
              >
                <option value="all">All statuses</option>
                <option value="checked-in">Checked in</option>
                <option value="on-break">On break (all)</option>
                <option value="tea-break">Tea break</option>
                <option value="lunch-break">Lunch break</option>
                <option value="checked-out">Checked out</option>
                <option value="not-in-yet">Not in yet</option>
                <option value="absent">Absent</option>
                <option value="off">On leave or holiday</option>
              </select>
              {(search || statusFilter !== 'all') && (
                <button
                  type="button"
                  className="fams-btn fams-btn-ghost"
                  onClick={() => { setSearch(''); setStatusFilter('all'); }}
                >
                  Clear filters
                </button>
              )}
            </>
          }
          footer={`${filtered.length} of ${workers.length} workers`}
        />
        </section>

        <aside className="fams-today-side">
        <DataPanel title="Requires action" data-tour="panel-alerts">
          {exceptions.length === 0 ? (
            <EmptyState
              title="No exceptions"
              description="All shifts are within normal parameters."
              action={{ label: 'View full roster', onClick: scrollToRoster }}
            />
          ) : (
            <div>
              {exceptions.map(ex => {
                const content = (
                  <>
                    <span className={`fams-dot fams-dot-${ex.type}`} />
                    <span className="text-[var(--text)] leading-snug">{ex.text}</span>
                  </>
                );

                if (ex.id === 'corrections') {
                  return (
                    <Link key={ex.id} to="/corrections" className="fams-exception-btn">
                      {content}
                    </Link>
                  );
                }

                if (ex.action) {
                  return (
                    <button key={ex.id} type="button" onClick={ex.action} className="fams-exception-btn">
                      {content}
                    </button>
                  );
                }

                return (
                  <div key={ex.id} className="fams-exception">
                    {content}
                  </div>
                );
              })}
            </div>
          )}
        </DataPanel>

        <DataPanel title="Shift status" data-tour="shift-status">
          {!activeShift ? (
            <EmptyState
              title="No shift configured"
              description="Configure shifts to track capacity and variance."
              action={isAdmin ? { label: 'Open settings', to: '/settings' } : undefined}
            />
          ) : (
            <dl className="divide-y divide-[var(--border)]">
              {[
                { label: 'Expected capacity', value: activeShift.capacity },
                { label: 'Present on shift', value: activeShift.present },
                { label: 'Variance', value: shiftVariance != null ? (shiftVariance >= 0 ? `+${shiftVariance}` : shiftVariance) : '—' },
              ].map(row => (
                <div key={row.label} className="flex items-center justify-between px-4 py-3 text-[13px]">
                  <dt className="text-[var(--muted)]">{row.label}</dt>
                  <dd className="font-semibold fams-mono">{row.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </DataPanel>

        <DataPanel title="Recent events" data-tour="panel-activity">
          {!dashboard?.recentActivity?.length ? (
            <EmptyState
              title="No events yet today"
              description="Check-ins and breaks will appear here as workers scan."
              action={{ label: 'Refresh', onClick: fetchAll }}
            />
          ) : (
            <ul>
              {dashboard.recentActivity.slice(0, 6).map((a: any, i: number) => (
                <li key={i} className="fams-event">
                  <Avatar name={a.worker} />
                  <span>
                    <b>{a.worker}</b>
                    <small>{a.action}</small>
                  </span>
                  <time>{a.time}</time>
                </li>
              ))}
            </ul>
          )}
        </DataPanel>

          <p className="fams-today-foot">
            {activeShift && <>{activeShift.name} shift, {activeShift.startTime}–{activeShift.endTime} · </>}
            <span style={connected ? { color: 'var(--success)' } : undefined}>{connected ? 'Live' : 'Live feed unavailable'}</span>
            {lastUpdatedAt && <> · updated {lastUpdatedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</>}
          </p>
        </aside>
      </div>
    </PageShell>
  );
}
