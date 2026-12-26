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
export type PayslipMonth = {
  month: string; closed: boolean; frozen: boolean; factory: Factory;
  holidays: { date: string; name: string }[]; payslips: Payslip[]; held: string[];
};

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
