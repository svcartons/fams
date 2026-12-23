import { Download } from 'lucide-react';
import { useState, useEffect, useMemo, useRef } from 'react';
import { getAuditLogs, type AuditLog } from '../../api/client';
import { PageShell, DataPanel, ErrorState } from './layout/PageShell';
import { DataTable, type DataTableColumn } from './ui/DataTable';
import { downloadCsv } from './ui/csv';
import { PrintButton } from './ui/PrintButton';

function actionClass(action: string) {
  if (action === 'Manual Override' || action === 'Manual Event') return 'fams-flag fams-flag-warning';
  if (action === 'Correction Approved') return 'fams-flag';
  if (action === 'Correction Rejected') return 'fams-flag fams-flag-danger';
  return 'fams-flag';
}

const wide = { className: 'hidden sm:table-cell', cellClassName: 'hidden sm:table-cell' };

export function AuditLogs() {
  const [searchQuery, setSearchQuery] = useState('');
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef(0);

  /** `quiet` keeps what is on screen when a background refresh fails. */
  const fetchData = async (search?: string, quiet = false) => {
    const request = ++latest.current;
    const isLatest = () => request === latest.current;
    try {
      if (!quiet) setLoading(true);
      const data = await getAuditLogs(search);
      if (!isLatest()) return;
      setLogs(data);
      setError(null);
    } catch (err: any) {
      if (isLatest() && !quiet) setError(err.message ?? 'Failed to load audit logs');
    } finally {
      if (isLatest()) setLoading(false);
    }
  };

  useEffect(() => {
    const search = searchQuery || undefined;
    // Wait for typing to stop; opening the page does not wait
    const first = setTimeout(() => fetchData(search), search ? 400 : 0);
    // New entries appear by themselves, while someone is looking
    const refresh = () => { if (!document.hidden) fetchData(search, true); };
    const timer = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [searchQuery]);

  const formatTimestamp = (dateStr: string) =>
    new Date(dateStr).toLocaleString('en-IN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });

  const columns: DataTableColumn<AuditLog>[] = useMemo(() => [
    {
      // Phones: the whole entry in one column, since six do not fit
      id: 'entry',
      header: 'Entry',
      className: 'sm:hidden',
      cellClassName: 'sm:hidden',
      render: row => (
        <div className="space-y-1 break-words whitespace-normal">
          <div className="flex items-start justify-between gap-2">
            <span className={actionClass(row.action)}>{row.action}</span>
            <span className="text-xs text-[var(--muted)] text-right">{formatTimestamp(row.createdAt)}</span>
          </div>
          <p>{row.target}</p>
          <p className="text-[var(--muted)]">{row.details}</p>
          <p className="text-xs text-[var(--muted)]">{row.actor} · <span className="fams-mono break-all">{row.ipAddress}</span></p>
        </div>
      ),
    },
    {
      id: 'time',
      header: 'Timestamp',
      ...wide,
      sortable: true,
      mono: true,
      sortValue: row => row.createdAt,
      render: row => formatTimestamp(row.createdAt),
    },
    {
      id: 'actor',
      header: 'Actor',
      ...wide,
      sortable: true,
      sortValue: row => row.actor,
      render: row => <span className="font-medium">{row.actor}</span>,
    },
    {
      id: 'action',
      header: 'Action',
      ...wide,
      sortable: true,
      sortValue: row => row.action,
      render: row => <span className={actionClass(row.action)}>{row.action}</span>,
    },
    {
      id: 'target',
      header: 'Target',
      ...wide,
      sortable: true,
      sortValue: row => row.target,
      render: row => row.target,
    },
    {
      id: 'details',
      header: 'Details',
      ...wide,
      render: row => <span className="block max-w-md truncate text-[var(--muted)]" title={row.details}>{row.details}</span>,
    },
    {
      id: 'ip',
      header: 'IP',
      ...wide,
      mono: true,
      sortable: true,
      sortValue: row => row.ipAddress,
      render: row => row.ipAddress,
    },
  ], []);

  const handleExport = () => {
    downloadCsv(
      `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Timestamp', 'Actor', 'Action', 'Target', 'Details', 'IP Address'],
      logs.map(l => [formatTimestamp(l.createdAt), l.actor, l.action, l.target, l.details, l.ipAddress]),
    );
  };

  if (error) {
    return <ErrorState title="Failed to load audit logs" message={error} onRetry={() => fetchData()} />;
  }

  return (
    <PageShell
      title="Audit log"
      description="Immutable record of system changes and user actions."
      printTitle="FAMS Audit Log"
      actions={
        <>
          <PrintButton />
          <button type="button" onClick={handleExport} data-tour="audit-export" className="fams-btn fams-btn-primary">
            <Download className="w-4 h-4" /> Export CSV
          </button>
        </>
      }
    >
      <DataPanel>
        <DataTable
          columns={columns}
          data={logs}
          rowKey={row => row.id}
          loading={loading}
          emptyTitle="No audit entries found"
          emptyDescription="Try a different search term."
          search={{
            value: searchQuery,
            onChange: setSearchQuery,
            placeholder: 'Search actor, action, target…',
            'data-tour': 'audit-search',
          }}
          footer={`${logs.length} record${logs.length === 1 ? '' : 's'}`}
          data-tour="audit-table"
        />
      </DataPanel>
    </PageShell>
  );
}
