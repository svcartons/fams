/**
 * A month's attendance as one row per worker, for importing into HR or payroll software
 * (greytHR, Keka, Zoho Payroll and others map these columns on their import screen).
 */

export type HrSummaryInput = {
  employeeCode: string;
  name: string;
  department: string;
  daysPresent: number;
  incompleteDays: number;
  totalRegularHours: number;
  overtimeHours: number;
  /** Leave taken, counting half days as half */
  leaveDays?: number;
  /** Days with leave and no work, which are not absences */
  daysOnLeave?: number;
  isActive: boolean;
};

export const HR_SUMMARY_HEADERS = [
  'Employee Code', 'Employee Name', 'Department', 'Period From', 'Period To',
  'Working Days', 'Days Present', 'Days Absent', 'Incomplete Days', 'Normal Hours', 'Overtime Hours', 'Leave Days',
];

export function hrSummaryRows(
  records: HrSummaryInput[],
  period: { from: string; to: string; workingDays: number },
): (string | number)[][] {
  return records
    // Someone who left and did not work this period has nothing to report
    .filter(r => r.isActive || r.daysPresent > 0)
    .map(r => [
      r.employeeCode,
      r.name,
      r.department,
      period.from,
      period.to,
      period.workingDays,
      r.daysPresent,
      Math.max(0, period.workingDays - r.daysPresent - (r.daysOnLeave ?? 0)),
      r.incompleteDays,
      r.totalRegularHours,
      r.overtimeHours,
      r.leaveDays ?? 0,
    ]);
}
