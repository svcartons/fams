import { getStoredSessionToken } from '../../api/client';

export type DayMark = 'P' | 'h' | 'L' | 'U' | 'H' | 'N' | 'W' | 'A' | 'M' | '';
export type LineKind = 'fullDays' | 'partDays' | 'offDays' | 'holiday' | 'leave' | 'overtime' | 'bonus' | 'tax' | 'advance' | 'deduction';
export type PayslipLine = { kind: LineKind; reason?: string; days?: number; hours?: number; rate?: number; amount: number };
export type Payslip = {
  employeeCode: string; name: string; department: string;
  shift: { start: string; end: string } | null;
  days: DayMark[];
  earned: PayslipLine[]; totalEarned: number;
  taken: PayslipLine[]; totalTaken: number;
  toPay: number;
  advance: { before: number; left: number } | null;
  leave: { used: number; left: number } | null;
};
export type Factory = { name: string; address: string };
/** What a sheet needs besides the payslip itself */
export type SheetData = { month: string; factory: Factory; holidays: { date: string; name: string }[] };
export type PayslipMonth = SheetData & {
  closed: boolean; frozen: boolean; payslips: Payslip[]; held: string[];
  /** Workers with a working link for this month */
  links: Record<string, 'sent' | 'opened'>;
};
export type Shared = SheetData & { payslip: Payslip };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredSessionToken();
  const res = await fetch(`/api/payslips${path}`, {
    ...init, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not reach FAMS. Check the internet and try again.');
  return body as T;
}
export const getPayslips = (month: string) => call<PayslipMonth>(`?month=${month}`);
export const saveFactory = (factory: Factory) => call<Factory>('/factory', { method: 'PUT', body: JSON.stringify(factory) });
export const sharePayslip = (employeeCode: string, month: string, language: string) =>
  call<{ token: string; phone: string }>('/share', { method: 'POST', body: JSON.stringify({ employeeCode, month, language }) });

export const stopPayslipLink = (employeeCode: string, month: string) =>
  call<{ ok: true }>('/share/stop', { method: 'POST', body: JSON.stringify({ employeeCode, month }) });

export class SharedError extends Error {
  constructor(readonly code: string, readonly left?: number) {
    super(code);
  }
}
/** Opens a payslip from its private link. No sign-in is sent. */
export async function openShared(token: string, digits: string): Promise<Shared> {
  const res = await fetch('/api/payslips/shared', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, digits }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SharedError(body.code ?? 'FAILED', body.left);
  return body as Shared;
}
