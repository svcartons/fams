import { settingBool, settingNum } from './settingsDefaults';
import { readHolidays } from './holidays';
import type { DayRules } from './attendanceCalc';
import type { ShiftTimes } from './shiftTimes';

export type PayrollSettings = {
  overtimeThreshold: number;
  deductBreaks: boolean;
  teaBreakDurationMs: number;
  lunchBreakDurationMs: number;
  payrollDeductBreaks: boolean;
  payrollIncludeOvertime: boolean;
  payrollTaxRate: number;
  payrollRounding: string;
  weekendMultiplier: number;
  holidayMultiplier: number;
  nightDiffRate: number;
  nightDiffStart: string;
  weekendOT: boolean;
  /** Days of the week that count as weekend; 0 is Sunday. */
  weeklyOffDays: number[];
  holidayPay: boolean;
  nightDiff: boolean;
  /** Every holiday, for the higher wage when someone works on it */
  holidays: string[];
  /** Holidays that pay a day's wage to everyone, worked or not */
  paidHolidays: string[];
  /** Minutes after the shift start a check-in still counts as on time */
  gracePeriodMs: number;
  /** Minutes before the shift end a final check-out still counts as a full shift */
  earlyCheckoutMs: number;
};

export function buildPayrollSettings(settings: Record<string, string>): PayrollSettings {
  const calendar = readHolidays(settings.holiday_calendar) ?? [];
  return {
    overtimeThreshold: settingNum(settings, 'overtimeThreshold', 10),
    deductBreaks: settingBool(settings, 'deductBreaks', true),
    teaBreakDurationMs: settingNum(settings, 'teaBreakDuration', 15) * 60000,
    lunchBreakDurationMs: settingNum(settings, 'lunchBreakDuration', 30) * 60000,
    payrollDeductBreaks: settingBool(settings, 'payroll_deduct_breaks', true),
    payrollIncludeOvertime: settingBool(settings, 'payroll_include_overtime', true),
    payrollTaxRate: settingNum(settings, 'payroll_tax_rate', 22),
    payrollRounding: settings.payroll_rounding || 'nearest_15',
    weekendMultiplier: settingNum(settings, 'weekendMultiplier', 1.5),
    holidayMultiplier: settingNum(settings, 'holidayMultiplier', 2),
    nightDiffRate: settingNum(settings, 'nightDiffRate', 1.25),
    nightDiffStart: settings.nightDiffStart || '22:00',
    weekendOT: settingBool(settings, 'weekendOT', true),
    weeklyOffDays: (settings.weekly_off_days ?? '0,6').split(',').filter(Boolean).map(Number),
    holidayPay: settingBool(settings, 'holidayPay', true),
    nightDiff: settingBool(settings, 'nightDiff', false),
    holidays: calendar.map((h) => h.date),
    paidHolidays: calendar.filter((h) => h.paid).map((h) => h.date),
    gracePeriodMs: Math.max(0, settingNum(settings, 'gracePeriod', 10)) * 60000,
    earlyCheckoutMs: Math.max(0, settingNum(settings, 'earlyCheckout', 15)) * 60000,
  };
}

/** How one worker's day is read from the punches. */
export function dayRules(ps: PayrollSettings, shift?: ShiftTimes | null): DayRules {
  // Operational deductBreaks is the single source of truth (payroll_deduct_breaks aliases it).
  return {
    deductBreaks: ps.deductBreaks,
    paidLunchMs: ps.lunchBreakDurationMs,
    shift,
    lateGraceMs: ps.gracePeriodMs,
    earlyLeaveGraceMs: ps.earlyCheckoutMs,
  };
}

/** Round worked hours per payroll_rounding setting. */
export function roundHours(hours: number, rule: string): number {
  const mins = hours * 60;
  switch (rule) {
    case 'exact':
      return hours;
    case 'nearest_5':
      return Math.round(mins / 5) * 5 / 60;
    case 'nearest_15':
      return Math.round(mins / 15) * 15 / 60;
    case 'nearest_30':
      return Math.round(mins / 30) * 30 / 60;
    default:
      return hours;
  }
}

function isWeekend(dateStr: string, offDays: number[]): boolean {
  return offDays.includes(new Date(dateStr + 'T12:00:00Z').getUTCDay());
}

function wageMultiplierForDate(dateStr: string, ps: PayrollSettings): number {
  let mult = 1;
  if (ps.holidayPay && ps.holidays.includes(dateStr)) {
    mult = Math.max(mult, ps.holidayMultiplier);
  }
  if (ps.weekendOT && isWeekend(dateStr, ps.weeklyOffDays)) {
    mult = Math.max(mult, ps.weekendMultiplier);
  }
  return mult;
}

/** Compute daily pay from explicit regular + OT hour splits. */
export function computeDailyPayFromSplit(
  regularHours: number,
  overtimeHours: number,
  dateStr: string,
  worker: { dailyWage: number; overtimeRate: number },
  ps: PayrollSettings,
  shiftHours: number,
): {
  regularHours: number;
  overtimeHours: number;
  basePay: number;
  otPay: number;
  gross: number;
  tax: number;
  net: number;
} {
  const mult = wageMultiplierForDate(dateStr, ps);
  const reg = roundHours(regularHours, ps.payrollRounding);
  const ot = ps.payrollIncludeOvertime ? roundHours(overtimeHours, ps.payrollRounding) : 0;
  // Rounded like the hours, so a shift worked in full always pays the full wage
  const fullDay = roundHours(shiftHours, ps.payrollRounding);
  // Profile overtimeRate (₹/hr from worker create/edit) is the sole OT pay rate.
  // Weekend/holiday multipliers apply to daily wage only — not to OT.
  const otRate = Number(worker.overtimeRate) || 0;

  let basePay = 0;
  if (reg >= fullDay) {
    basePay = worker.dailyWage * mult;
  } else if (reg > 0) {
    basePay = (reg / fullDay) * worker.dailyWage * mult;
  }

  const otPay = ot > 0 && otRate > 0 ? ot * otRate : 0;
  const gross = basePay + otPay;
  const tax = gross * (ps.payrollTaxRate / 100);

  return {
    regularHours: reg,
    overtimeHours: ot,
    basePay: parseFloat(basePay.toFixed(2)),
    otPay: parseFloat(otPay.toFixed(2)),
    gross: parseFloat(gross.toFixed(2)),
    tax: parseFloat(tax.toFixed(2)),
    net: parseFloat((gross - tax).toFixed(2)),
  };
}
