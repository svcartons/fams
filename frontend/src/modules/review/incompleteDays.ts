/** The worker-days checked in without a check-out, oldest first. */
type SalaryRow = { name: string; employeeCode: string; dailyBreakdown: Array<{ date: string; status: string }> };

export function incompleteDays(records: SalaryRow[], today: string) {
  return records
    .flatMap((r) =>
      r.dailyBreakdown
        .filter((d) => d.status === 'incomplete')
        .map((d) => ({ name: r.name, employeeCode: r.employeeCode, date: d.date, today: d.date === today })),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
