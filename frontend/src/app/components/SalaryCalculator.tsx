import { Person } from './ui/PersonAvatar';
import { Download, Edit2, Check, X, ChevronDown, ChevronUp, FileText, Lock, Unlock } from 'lucide-react';
import { useState, useEffect, useRef, Fragment } from 'react';
import { useShownAgain } from './ui/TabPane';
import { toast } from 'sonner';
import {
  getSalaryReport,
  updateWorker,
  getSettings,
  saveSalaryOverride,
  clearSalaryOverride,
  createPayrollExport,
  downloadPayrollExport,
  unfinalizePayrollExport,
  type SalaryRecord,
} from '../../api/client';
import { useAuth } from '../hooks/useAuth';
import { PageShell, DataPanel, EmptyState } from './layout/PageShell';
import { PrintButton } from './ui/PrintButton';
import { downloadCsv } from './ui/csv';
import { HR_SUMMARY_HEADERS, hrSummaryRows } from '../utils/hrSummary';
import { AdvancesPanel } from './AdvancesPanel';
import { Link } from 'react-router';
import { incompleteDays } from '../../modules/review';
import { PayItems } from '../../modules/payItems';

type DayOverrideEdit = {
  employeeCode: string;
  date: string;
  regularHours: string;
  overtimeHours: string;
  reason: string;
};

function currencySymbol(code?: string) {
  if (code === 'USD') return '$';
  if (code === 'EUR') return '€';
  if (code === 'GBP') return '£';
  return '₹';
}

/** Pay for days not worked, which is part of the gross but not of the base. */
function offLine(r: SalaryRecord, sym: string) {
  const parts = [
    r.paidHolidays ? `${r.paidHolidays} paid holiday${r.paidHolidays === 1 ? '' : 's'}` : '',
    r.leaveDays ? `${r.leaveDays} leave${r.paidLeaveDays === r.leaveDays ? '' : ` (${r.paidLeaveDays ?? 0} paid)`}` : '',
  ].filter(Boolean);
  const pay = (r.holidayPay ?? 0) + (r.leavePay ?? 0);
  return parts.join(', ') + (pay ? ` · + ${sym}${pay.toLocaleString('en-IN')}` : '');
}

export function SalaryCalculator({ embedded = false, active = true }: { embedded?: boolean; active?: boolean }) {
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
  const [records, setRecords] = useState<SalaryRecord[]>([]);
  const [totalPayout, setTotalPayout] = useState(0);
  const [totalTax, setTotalTax] = useState(0);
  const [totalNet, setTotalNet] = useState(0);
  const [incompleteDayCount, setIncompleteDayCount] = useState(0);
  const [period, setPeriod] = useState<{ from: string; to: string; workingDays: number } | null>(null);
  const [currency, setCurrency] = useState('INR');
  const [finalized, setFinalized] = useState(false);
  const [payrollWarning, setPayrollWarning] = useState<string | null>(null);
  const [finalizedExportId, setFinalizedExportId] = useState<string | null>(null);
  const [canExport, setCanExport] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRate, setEditingRate] = useState<string>('');
  const [editingOtId, setEditingOtId] = useState<string | null>(null);
  const [editingOtRate, setEditingOtRate] = useState<string>('');

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingDay, setEditingDay] = useState<DayOverrideEdit | null>(null);

  const [isUpdating, setIsUpdating] = useState(false);
  const { user } = useAuth();
  const [canPayItems, setCanPayItems] = useState(user?.role === 'admin');
  const [hasPermission, setHasPermission] = useState<boolean | null>(user?.role === 'admin' ? true : null);
  const sym = currencySymbol(currency);

  useEffect(() => {
    getSettings()
      .then((s) => {
        if (user?.role !== 'admin' && s.perm_supervisor_salary_view === 'false') {
          setHasPermission(false);
        } else {
          setHasPermission(true);
        }
        setCurrency(s.payroll_currency || 'INR');
        setCanExport(user?.role === 'admin' || s.perm_supervisor_export_payroll === 'true');
        setCanPayItems(user?.role === 'admin' || (user?.role === 'supervisor' && s.perm_supervisor_pay_items === 'true'));
      })
      .catch(() => {
        if (user?.role !== 'admin') setHasPermission(false);
        else setHasPermission(true);
      });
  }, [user?.role]);

  const asked = useRef(0);
  const fetchData = async (month: string) => {
    // Only the newest question's answer is shown
    const mine = ++asked.current;
    try {
      setLoading(true);
      setError(null);
      const data = await getSalaryReport(month);
      if (mine !== asked.current) return;
      setRecords(data.records);
      setTotalPayout(data.totalPayout);
      setTotalTax(data.totalTax ?? data.records.reduce((s, r) => s + (r.tax ?? 0), 0));
      setTotalNet(data.totalNet ?? data.records.reduce((s, r) => s + (r.net ?? r.salary), 0));
      setIncompleteDayCount(data.incompleteDayCount ?? 0);
      setPeriod(data.from && data.to ? { from: data.from, to: data.to, workingDays: data.workingDays ?? 0 } : null);
      setFinalized(!!data.finalized);
      setPayrollWarning(data.warning ?? null);
      setFinalizedExportId(data.finalizedExportId ?? null);
      if (data.currency) setCurrency(data.currency);
    } catch (err: any) {
      if (mine === asked.current) setError(err.message ?? 'Failed to load salary report');
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (hasPermission === true) {
      // Another month starts empty; coming back to this tab keeps what is shown while it refreshes
      setRecords([]);
      fetchData(selectedMonth);
    }
  }, [selectedMonth, hasPermission]);
  useShownAgain(active, () => { if (hasPermission) void fetchData(selectedMonth); });
  const waiting = loading && records.length === 0;

  const handleExportFinalize = async () => {
    if (!canExport) {
      toast.error('You do not have permission to export payroll');
      return;
    }
    if (incompleteDayCount > 0) {
      const proceed = confirm(
        `${incompleteDayCount} incomplete day(s) in this month. Export and finalize anyway?`,
      );
      if (!proceed) return;
    }
    setExporting(true);
    try {
      const created = await createPayrollExport({
        month: selectedMonth,
        period: selectedMonth,
        format: 'csv',
        finalize: true,
      });
      await downloadPayrollExport(created.id);
      toast.success('Payroll exported and finalized');
      await fetchData(selectedMonth);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to export payroll');
    } finally {
      setExporting(false);
    }
  };

  const handleUnfinalize = async () => {
    if (!finalizedExportId || user?.role !== 'admin') return;
    if (!confirm('Unfinalize this pay period? Overrides and wage edits will be allowed again.')) return;
    try {
      await unfinalizePayrollExport(finalizedExportId);
      toast.success('Pay period unlocked');
      await fetchData(selectedMonth);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to unfinalize');
    }
  };

  const handleStartEditRate = (record: SalaryRecord) => {
    if (finalized) {
      toast.error('This month is finalized. Unfinalize before changing daily wages.');
      return;
    }
    setEditingOtId(null);
    setEditingId(record.employeeCode);
    setEditingRate(record.dailyWage.toString());
  };

  const handleSaveRate = async (employeeCode: string) => {
    setIsUpdating(true);
    try {
      if (!editingRate || isNaN(parseFloat(editingRate))) throw new Error('Invalid wage');
      const rate = parseFloat(editingRate);
      await updateWorker(employeeCode, { dailyWage: rate } as any);
      await fetchData(selectedMonth);
      setEditingId(null);
      toast.success('Daily wage updated');
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to update rate');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleStartEditOtRate = (record: SalaryRecord) => {
    if (finalized) {
      toast.error('This month is finalized. Unfinalize before changing overtime rates.');
      return;
    }
    setEditingId(null);
    setEditingOtId(record.employeeCode);
    setEditingOtRate((record.overtimeRate ?? 0).toString());
  };

  const handleSaveOtRate = async (employeeCode: string) => {
    setIsUpdating(true);
    try {
      if (editingOtRate === '' || isNaN(parseFloat(editingOtRate))) throw new Error('Invalid OT rate');
      const rate = parseFloat(editingOtRate);
      await updateWorker(employeeCode, { overtimeRate: rate } as any);
      await fetchData(selectedMonth);
      setEditingOtId(null);
      toast.success('Overtime rate updated — OT pay uses this profile rate');
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to update OT rate');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleSaveOverride = async () => {
    if (!editingDay) return;
    try {
      setIsUpdating(true);
      const reg = parseFloat(editingDay.regularHours);
      const ot = parseFloat(editingDay.overtimeHours);
      if (isNaN(reg) || isNaN(ot)) throw new Error('Invalid hours');

      await saveSalaryOverride({
        employeeCode: editingDay.employeeCode,
        date: editingDay.date,
        regularHours: reg,
        overtimeHours: ot,
        reason: editingDay.reason.trim() || 'Manual adjustment in salary calculator',
      });

      toast.success('Hours updated');
      await fetchData(selectedMonth);
      setEditingDay(null);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to save override');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleClearOverride = async (employeeCode: string, date: string) => {
    if (finalized) {
      toast.error('This month is finalized. Unfinalize before clearing overrides.');
      return;
    }
    try {
      setIsUpdating(true);
      await clearSalaryOverride({ employeeCode, date });
      toast.success('Override cleared');
      await fetchData(selectedMonth);
      setEditingDay(null);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to clear override');
    } finally {
      setIsUpdating(false);
    }
  };

  if (hasPermission === null) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[var(--background)]">
        <div className="w-8 h-8 border-2 border-gray-200 border-t-gray-700 rounded-full animate-spin" />
      </div>
    );
  }

  if (hasPermission === false) {
    const denied = (
      <EmptyState
        title="Access restricted"
        description="You do not have permission to view payroll data."
        action={{ label: 'View attendance reports', to: '/reports?tab=attendance' }}
      />
    );
    if (embedded) return denied;
    return <PageShell title="Salary">{denied}</PageShell>;
  }

  const toolbar = (
    <div className="flex flex-wrap gap-2 mb-4 items-center">
      <input
        type="month"
        value={selectedMonth}
        onChange={(e) => setSelectedMonth(e.target.value)}
        data-tour="salary-month"
        className="fams-input w-auto"
      />
      {canExport && (
        <button
          type="button"
          id="btn-download-payroll"
          data-tour="btn-download-payroll"
          onClick={handleExportFinalize}
          disabled={exporting}
          className="fams-btn fams-btn-primary"
        >
          <Download className="w-3.5 h-3.5" /> {exporting ? 'Exporting…' : 'Export & finalize CSV'}
        </button>
      )}
      {canExport && period && (
        <button
          type="button"
          onClick={() => downloadCsv(
            `fams-attendance-summary-${selectedMonth}.csv`,
            HR_SUMMARY_HEADERS,
            hrSummaryRows(records.map(r => ({
              ...r,
              incompleteDays: r.incompleteDays ?? 0,
              totalRegularHours: r.totalRegularHours ?? 0,
              daysOnLeave: r.dailyBreakdown.filter(d => d.status === 'leave').length,
            })), period),
          )}
          disabled={loading || records.length === 0}
          title="One row per worker: days present, days absent and overtime hours, for importing into HR or payroll software"
          className="fams-btn fams-btn-outline"
        >
          <Download className="w-3.5 h-3.5" /> HR summary CSV
        </button>
      )}
      {finalized && (
        <Link to={`/payslips?month=${selectedMonth}`} className="fams-btn fams-btn-outline">
          <FileText className="w-3.5 h-3.5" /> Payslips
        </Link>
      )}
      {finalized && user?.role === 'admin' && finalizedExportId && (
        <button type="button" onClick={handleUnfinalize} className="fams-btn fams-btn-outline">
          <Unlock className="w-3.5 h-3.5" /> Unfinalize
        </button>
      )}
      <PrintButton />
      {finalized && (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--warning)] px-2.5 py-1 border border-[color-mix(in_srgb,var(--warning)_35%,var(--border))] rounded-md bg-[color-mix(in_srgb,var(--warning)_8%,white)]">
          <Lock className="w-3.5 h-3.5" /> Finalized
        </span>
      )}
    </div>
  );

  const totalAdvance = records.reduce((s, r) => s + (r.advanceDeducted ?? 0), 0);
  const totalBonus = records.reduce((s, r) => s + (r.bonus ?? 0), 0);
  const totalDeductions = records.reduce((s, r) => s + (r.deductions ?? 0), 0);
  const belowZero = records.filter((r) => (r.finalPay ?? 0) < 0);
  const totalFinal = records.reduce((s, r) => s + (r.finalPay ?? r.net ?? r.salary), 0);
  const totalRegHours = records.reduce((s, r) => s + (r.totalRegularHours ?? 0), 0);

  const missing = incompleteDays(records, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));

  const content = (
    <>
      {toolbar}
      {payrollWarning && <div className="fams-alert fams-alert-warning mb-4" role="alert">{payrollWarning}</div>}
      {incompleteDayCount > 0 && (
        <div className="fams-alert fams-alert-warning mb-4" role="status">
          <p>{incompleteDayCount} incomplete day(s) this month (checked in without checkout). Fix these before finalizing.</p>
          <ul className="mt-1 max-h-24 overflow-y-auto" tabIndex={0} aria-label="Incomplete days">
            {missing.map((m) => (
              <li key={`${m.employeeCode}-${m.date}`}>
                {m.name} ({m.employeeCode}) · {new Date(`${m.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                {m.today ? ' · still in progress today' : ''}
              </li>
            ))}
          </ul>
          <Link to="/review" className="underline font-medium">Open Review</Link>
        </div>
      )}
      {belowZero.length > 0 && (
        <div className="fams-alert fams-alert-warning mb-4" role="alert">
          Deductions are more than the pay for {belowZero.map((r) => r.name).join(', ')}. Remove or lower one before you finalize this month.
        </div>
      )}
      <div className="fams-stat-bar mb-4">
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg">{waiting ? '—' : records.length}</p>
          <p className="fams-stat-label">workers</p>
        </div>
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg">{waiting ? '—' : totalRegHours.toFixed(1)}</p>
          <p className="fams-stat-label">regular hours</p>
        </div>
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg">
            {waiting ? '—' : records.reduce((s, r) => s + r.overtimeHours, 0).toFixed(1)}
          </p>
          <p className="fams-stat-label">OT hours</p>
        </div>
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg fams-mono">
            {waiting ? '—' : `${sym}${totalPayout.toLocaleString('en-IN')}`}
          </p>
          <p className="fams-stat-label">gross</p>
        </div>
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg fams-mono">
            {waiting ? '—' : `${sym}${totalTax.toLocaleString('en-IN')}`}
          </p>
          <p className="fams-stat-label">tax (flat %)</p>
        </div>
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg fams-mono">
            {waiting ? '—' : `${sym}${totalNet.toLocaleString('en-IN')}`}
          </p>
          <p className="fams-stat-label">net</p>
        </div>
        {(totalBonus > 0 || totalDeductions > 0) && (
          <div className="fams-stat-cell">
            <p className="fams-stat-value text-lg fams-mono">+{sym}{totalBonus.toLocaleString('en-IN')} −{sym}{totalDeductions.toLocaleString('en-IN')}</p>
            <p className="fams-stat-label">bonus, deductions</p>
          </div>
        )}
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg fams-mono">
            {waiting ? '—' : `${sym}${totalAdvance.toLocaleString('en-IN')}`}
          </p>
          <p className="fams-stat-label">advances taken off</p>
        </div>
        <div className="fams-stat-cell">
          <p className="fams-stat-value text-lg fams-mono">
            {waiting ? '—' : `${sym}${totalFinal.toLocaleString('en-IN')}`}
          </p>
          <p className="fams-stat-label">to pay</p>
        </div>
      </div>

      <DataPanel id="payroll-table" data-tour="payroll-table">
        <div className="overflow-x-auto">
          <table className="fams-table">
            <thead>
              <tr>
                <th className="w-10" />
                <th>Worker</th>
                <th>Regular hrs</th>
                <th>Daily wage / base</th>
                <th>OT (profile ₹/hr)</th>
                <th>Gross</th>
                <th>Net</th>
                <th>Bonus, deductions</th>
                <th>Advance</th>
                <th>Final to pay</th>
              </tr>
            </thead>
            <tbody>
              {error ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-[var(--danger)]">
                    {error}
                  </td>
                </tr>
              ) : loading && records.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-[var(--muted)]">
                    Calculating payroll…
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-[var(--muted)]">
                    No records for this month
                  </td>
                </tr>
              ) : (
                records.map((record) => (
                  <Fragment key={record.employeeCode}>
                    <tr className={expandedId === record.employeeCode ? 'bg-[var(--gray-50)]' : ''}>
                      <td>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedId(expandedId === record.employeeCode ? null : record.employeeCode)
                          }
                          className="fams-btn fams-btn-ghost !h-8 !w-8 !p-0"
                          aria-label={`${expandedId === record.employeeCode ? 'Hide' : 'Show'} days for ${record.name}`}
                        >
                          {expandedId === record.employeeCode ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td>
                        <Person name={record.name} detail={record.employeeCode} />
                      </td>
                      <td className="fams-mono">{(record.totalRegularHours ?? 0).toFixed(1)}</td>
                      <td>
                        <div className="flex flex-col">
                          <div className="flex items-center gap-2 group">
                            {editingId === record.employeeCode && user?.role === 'admin' ? (
                              <div className="flex items-center gap-2">
                                <span className="text-[var(--muted)] text-[11px]">/day</span>
                                <span className="text-[var(--muted)]">{sym}</span>
                                <input
                                  type="number"
                                  className="fams-input w-20 text-right py-1"
                                  value={editingRate}
                                  onChange={(e) => setEditingRate(e.target.value)}
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveRate(record.employeeCode)}
                                  disabled={isUpdating}
                                  className="text-[var(--success)]"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  disabled={isUpdating}
                                  className="text-[var(--danger)]"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="font-medium fams-mono">
                                  {sym}
                                  {record.baseSalary.toLocaleString('en-IN')}
                                </span>
                                {user?.role === 'admin' && !finalized && (
                                  <button
                                    type="button"
                                    title="Edit daily wage (₹/day)"
                                    onClick={() => handleStartEditRate(record)}
                                    className="fams-on-hover text-[var(--muted)]"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                          <span className="text-[11px] text-[var(--muted)]">
                            {record.daysPresent} days · daily wage {sym}
                            {record.dailyWage.toLocaleString('en-IN')}/day
                          </span>
                          {offLine(record, sym) && <span className="text-[11px] text-[var(--muted)]">{offLine(record, sym)}</span>}
                        </div>
                      </td>
                      <td>
                        <div className="flex flex-col group">
                          {editingOtId === record.employeeCode && user?.role === 'admin' ? (
                            <div className="flex items-center gap-2">
                              <span className="text-[var(--muted)] text-[11px]">/hr</span>
                              <span className="text-[var(--muted)]">{sym}</span>
                              <input
                                type="number"
                                className="fams-input w-20 text-right py-1"
                                value={editingOtRate}
                                onChange={(e) => setEditingOtRate(e.target.value)}
                                autoFocus
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveOtRate(record.employeeCode)}
                                disabled={isUpdating}
                                className="text-[var(--success)]"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingOtId(null)}
                                disabled={isUpdating}
                                className="text-[var(--danger)]"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="fams-mono">
                                {record.overtimeHours}h / {sym}
                                {record.overtimePay.toLocaleString('en-IN')}
                              </span>
                              {user?.role === 'admin' && !finalized && (
                                <button
                                  type="button"
                                  title="Edit overtime rate (₹/hr) from worker profile"
                                  onClick={() => handleStartEditOtRate(record)}
                                  className="fams-on-hover text-[var(--muted)]"
                                >
                                  <Edit2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                          <span className="text-[11px] text-[var(--muted)]">
                            rate {sym}
                            {(record.overtimeRate ?? 0).toLocaleString('en-IN')}/hr
                          </span>
                        </div>
                      </td>
                      <td className="font-medium fams-mono">
                        {sym}
                        {record.salary.toLocaleString('en-IN')}
                      </td>
                      <td className="font-medium fams-mono">
                        {sym}
                        {(record.net ?? record.salary).toLocaleString('en-IN')}
                      </td>
                      <td className="fams-mono">
                        <div className="flex flex-col">
                          {!!record.bonus && <span className="text-[#047857]">+{sym}{record.bonus.toLocaleString('en-IN')}</span>}
                          {!!record.deductions && <span>−{sym}{record.deductions.toLocaleString('en-IN')}</span>}
                          {!record.bonus && !record.deductions && '—'}
                        </div>
                      </td>
                      <td className="fams-mono">
                        <div className="flex flex-col">
                          <span>
                            {record.advanceDeducted
                              ? `−${sym}${record.advanceDeducted.toLocaleString('en-IN')}`
                              : '—'}
                          </span>
                          {!!record.advanceOwed && (
                            <span className="text-[11px] text-[var(--muted)]">
                              {sym}
                              {record.advanceOwed.toLocaleString('en-IN')} still owed
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="font-semibold fams-mono">
                        {sym}
                        {(record.finalPay ?? record.net ?? record.salary).toLocaleString('en-IN')}
                      </td>
                    </tr>

                    {expandedId === record.employeeCode && (
                      <tr>
                        <td colSpan={10} className="bg-[var(--gray-50)]">
                          <div className="p-4 border border-[var(--border)] bg-[var(--surface)]">
                            <PayItems
                              employeeCode={record.employeeCode} name={record.name} month={selectedMonth} items={record.payItems ?? []}
                              sym={sym} canEdit={canPayItems && !finalized} onChanged={() => fetchData(selectedMonth)}
                            />
                            <h3 className="text-xs font-semibold text-[var(--muted)] uppercase mb-3">
                              Daily breakdown — shift hrs | OT hrs | pay
                            </h3>
                            <div
                              id="payroll-override"
                              data-tour="payroll-override"
                              className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2"
                            >
                              {record.dailyBreakdown.map((day) => (
                                <div
                                  key={day.date}
                                  className={`p-2 border text-left text-xs ${
                                    day.isOverridden
                                      ? 'border-[var(--warning)] bg-[var(--gray-50)]'
                                      : day.status === 'incomplete'
                                        ? 'border-[var(--danger)]'
                                        : 'border-[var(--border)]'
                                  }`}
                                >
                                  <p className="text-[10px] text-[var(--muted)] mb-1">
                                    {new Date(day.date + 'T12:00:00').toLocaleDateString('en-US', {
                                      day: 'numeric',
                                      month: 'short',
                                    })}
                                    {(day.status === 'holiday' || day.status === 'leave') && (
                                      <span className="ml-1">{day.status === 'holiday' ? 'Paid holiday' : day.dayPay > 0 ? 'Paid leave' : 'Unpaid leave'}</span>
                                    )}
                                    {day.status === 'incomplete' && (
                                      <span className="ml-1 text-[var(--danger)]">• incomplete</span>
                                    )}
                                  </p>

                                  {editingDay?.employeeCode === record.employeeCode &&
                                  editingDay?.date === day.date &&
                                  user?.role === 'admin' ? (
                                    <div className="flex flex-col gap-1">
                                      <label className="text-[10px] text-[var(--muted)]">Regular</label>
                                      <input
                                        type="number"
                                        value={editingDay.regularHours}
                                        onChange={(e) =>
                                          setEditingDay({ ...editingDay, regularHours: e.target.value })
                                        }
                                        className="fams-input w-full text-center py-0.5"
                                        autoFocus
                                      />
                                      <label className="text-[10px] text-[var(--muted)]">OT</label>
                                      <input
                                        type="number"
                                        value={editingDay.overtimeHours}
                                        onChange={(e) =>
                                          setEditingDay({ ...editingDay, overtimeHours: e.target.value })
                                        }
                                        className="fams-input w-full text-center py-0.5"
                                      />
                                      <label className="text-[10px] text-[var(--muted)]">Reason</label>
                                      <input
                                        type="text"
                                        value={editingDay.reason}
                                        onChange={(e) =>
                                          setEditingDay({ ...editingDay, reason: e.target.value })
                                        }
                                        className="fams-input w-full text-left py-0.5"
                                        placeholder="Required for audit"
                                      />
                                      <div className="flex gap-2 mt-1 justify-center">
                                        <button
                                          type="button"
                                          onClick={handleSaveOverride}
                                          disabled={isUpdating}
                                          className="text-[var(--success)]"
                                        >
                                          <Check className="w-3 h-3" />
                                        </button>
                                        {day.isOverridden && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleClearOverride(record.employeeCode, day.date)
                                            }
                                            disabled={isUpdating}
                                            className="text-[11px] text-[var(--danger)]"
                                          >
                                            Clear
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => setEditingDay(null)}
                                          disabled={isUpdating}
                                          className="text-[var(--danger)]"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div
                                      onClick={() =>
                                        user?.role === 'admin' &&
                                        !finalized &&
                                        setEditingDay({
                                          employeeCode: record.employeeCode,
                                          date: day.date,
                                          regularHours: day.regularHours.toString(),
                                          overtimeHours: day.overtimeHours.toString(),
                                          reason: '',
                                        })
                                      }
                                      className={`${user?.role === 'admin' && !finalized ? 'cursor-pointer hover:bg-[var(--gray-50)]' : ''}`}
                                    >
                                      <p className="fams-mono">
                                        <span className={day.isOverridden ? 'text-[var(--warning)]' : ''}>
                                          {day.regularHours}h
                                        </span>
                                        {' | '}
                                        <span className={day.overtimeHours > 0 ? 'text-[var(--accent)]' : ''}>
                                          {day.overtimeHours}h OT
                                        </span>
                                      </p>
                                      <p className="text-[10px] text-[var(--muted)] mt-0.5">
                                        {sym}
                                        {day.dayPay.toLocaleString('en-IN')}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                            <p className="mt-3 text-[11px] text-[var(--muted)]">
                              {finalized
                                ? 'Period is finalized — unfinalize to edit overrides or wages.'
                                : user?.role === 'admin'
                                  ? 'Click a day to override regular and OT hours (include a reason).'
                                  : 'Submit a manual correction for admin approval to fix missing hours.'}
                            </p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </DataPanel>

      <AdvancesPanel
        workers={records}
        sym={sym}
        isAdmin={user?.role === 'admin'}
        refreshKey={finalizedExportId ?? ''}
        onChange={() => fetchData(selectedMonth)}
      />
    </>
  );

  if (embedded) return content;
  return (
    <PageShell title="Salary" description="Monthly salary summary with per-day shift and OT breakdown.">
      {content}
    </PageShell>
  );
}
