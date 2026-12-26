import { Download, UserCheck } from 'lucide-react';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useShownAgain } from './ui/TabPane';
import { getDailyReport, type DailyRecord } from '../../api/client';
import { Person } from './ui/PersonAvatar';
import { PageShell, DataPanel } from './layout/PageShell';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { downloadCsv } from './ui/csv';
import { PrintButton } from './ui/PrintButton';
import { useAuth } from '../hooks/useAuth';
import { MarkPresentDialog, markable } from './MarkPresentDialog';

export function DailyReport({ embedded = false, active = true }: { embedded?: boolean; active?: boolean }) {
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [records, setRecords] = useState<DailyRecord[]>([]);
  const [summary, setSummary] = useState({
    total: 0, complete: 0, incomplete: 0, absent: 0, present: 0, attendancePct: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const asked = useRef(0);
  const fetchData = async (date: string) => {
    // Only the newest question's answer is shown
    const mine = ++asked.current;
    try {
      setLoading(true);
      const data = await getDailyReport(date);
      if (mine !== asked.current) return;
      setRecords(data.records);
      setSummary({
        total: data.summary.total,
        complete: data.summary.complete,
        incomplete: data.summary.incomplete,
        absent: data.summary.absent,
        present: data.summary.present ?? (data.summary.total - data.summary.absent),
        attendancePct: data.summary.attendancePct ?? (
          data.summary.total > 0
            ? parseFloat((((data.summary.total - data.summary.absent) / data.summary.total) * 100).toFixed(1))
            : 0
        ),
      });
      setError(null);
    } catch (err: any) {
      if (mine === asked.current) setError(err.message ?? 'Failed to load daily report');
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  };

  // Another day starts empty; coming back to this tab keeps what is shown while it refreshes
  useEffect(() => { setRecords([]); fetchData(selectedDate); }, [selectedDate]);
  useShownAgain(active, () => void fetchData(selectedDate));
  const waiting = loading && records.length === 0;

  const columns: DataTableColumn<DailyRecord>[] = useMemo(() => [
    {
      id: 'worker',
      header: 'Worker',
      sortable: true,
      sortValue: row => row.name,
      render: row => <Person name={row.name} detail={row.employeeCode} />,
    },
    {
      id: 'dept',
      header: 'Dept',
      sortable: true,
      sortValue: row => row.department,
      render: row => <span className="text-[var(--muted)]">{row.department}</span>,
    },
    { id: 'in', header: 'In', mono: true, sortable: true, sortValue: row => row.checkIn, render: row => row.checkIn },
    { id: 'out', header: 'Out', mono: true, sortable: true, sortValue: row => row.checkOut, render: row => row.checkOut },
    { id: 'presence', header: 'Presence', sortable: true, sortValue: row => row.totalPresence, render: row => row.totalPresence },
    { id: 'net', header: 'Net work', sortable: true, sortValue: row => row.netWork, render: row => <span className="font-medium">{row.netWork}</span> },
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      sortValue: row => row.status,
      render: row => (
        <span className="inline-flex flex-wrap gap-1">
          {row.overrideHours != null && row.status === 'absent'
            ? <span className="fams-chip is-in" title="Hours set by an administrator">Marked {row.overrideHours}h</span>
            : row.off ? <span className="fams-chip is-out">{row.off === 'leave' ? 'On leave' : 'Holiday'}</span>
            : <span className={`fams-chip capitalize is-${row.status === 'complete' ? 'in' : row.status === 'absent' ? 'check' : 'late'}`}>{row.status}</span>}
          {row.overrideHours != null && row.status !== 'absent' && <span className="fams-chip is-in" title="Hours set by an administrator">Set {row.overrideHours}h</span>}
          {row.late && <span className="fams-chip is-late">Late {row.lateMinutes}m</span>}
          {row.leftEarly && <span className="fams-chip is-late">Left early {row.earlyMinutes}m</span>}
        </span>
      ),
    },
  ], []);

  const handleExportCSV = () => {
    downloadCsv(
      `attendance-report-${selectedDate}.csv`,
      ['Worker ID', 'Name', 'Department', 'Check In', 'Tea Break', 'Lunch Break', 'Check Out', 'Total Presence', 'Net Work', 'Status', 'Late (min)', 'Left Early (min)'],
      records.map(r => [
        r.employeeCode, r.name, r.department, r.checkIn, r.teaBreak,
        r.lunchBreak, r.checkOut, r.totalPresence, r.netWork, r.status,
        r.late ? r.lateMinutes ?? 0 : '', r.leftEarly ? r.earlyMinutes ?? 0 : '',
      ]),
    );
  };

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
      <div id="report-calendar" data-tour="report-calendar">
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="fams-input"
          style={{ width: 'calc(10.5rem + 2px)' }}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {isAdmin && (
          <button
            type="button"
            onClick={() => setMarking(true)}
            disabled={waiting || markable(records).length === 0}
            title={markable(records).length === 0 ? 'No absent workers to mark for this day' : undefined}
            className="fams-btn fams-btn-outline"
          >
            <UserCheck className="w-3.5 h-3.5" /> Mark present
          </button>
        )}
        <button
          type="button"
          id="btn-download-csv"
          data-tour="btn-export-csv"
          onClick={handleExportCSV}
          className="fams-btn fams-btn-primary"
        >
          <Download className="w-3.5 h-3.5" /> Export CSV
        </button>
        <PrintButton />
      </div>
    </div>
  );

  const content = error ? (
    <div className="fams-card p-6 text-center">
      <p className="text-[13px] text-[var(--danger)] mb-3">{error}</p>
      <button type="button" onClick={() => fetchData(selectedDate)} className="fams-btn fams-btn-outline">Retry</button>
    </div>
  ) : (
    <>
      {toolbar}
      {marking && (
        <MarkPresentDialog
          date={selectedDate}
          records={records}
          onClose={() => setMarking(false)}
          onDone={() => { setMarking(false); void fetchData(selectedDate); }}
        />
      )}

      <div data-tour="report-summary" className="fams-stat-bar mb-4">
        <div className="fams-stat-cell">
          <p className="fams-stat-value">{waiting ? '—' : `${summary.attendancePct}%`}</p>
          <p className="fams-stat-label">attendance</p>
        </div>
        {[
          { label: 'total', value: waiting ? '—' : summary.total },
          { label: 'complete', value: waiting ? '—' : summary.complete },
          { label: 'incomplete', value: waiting ? '—' : summary.incomplete },
          { label: 'absent', value: waiting ? '—' : summary.absent },
        ].map(s => (
          <div key={s.label} className="fams-stat-cell">
            <p className="fams-stat-value text-lg">{s.value}</p>
            <p className="fams-stat-label">{s.label}</p>
          </div>
        ))}
      </div>

      <DataPanel id="report-timeline" data-tour="report-table">
        <DataTable
          columns={columns}
          data={records}
          rowKey={row => row.employeeCode}
          loading={waiting}
          emptyTitle="No records for this date"
          footer={`${records.length} worker${records.length === 1 ? '' : 's'}`}
        />
      </DataPanel>
    </>
  );

  if (embedded) return <>{content}</>;
  return (
    <PageShell title="Daily report" description={`Attendance records for ${selectedDate}.`}>
      {content}
    </PageShell>
  );
}
