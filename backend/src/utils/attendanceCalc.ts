export type DayAttendanceStatus = 'complete' | 'incomplete' | 'absent';

export type DayWorkResult = {
  workedHours: number;
  status: DayAttendanceStatus;
  hasCheckIn: boolean;
};

type BreakSettings = {
  /** Leave the time between Lunch and the return scan out of pay. Tea breaks are always paid. */
  deductBreaks: boolean;
};

/** Compute net worked hours and attendance status for a single work day. */
export function computeDayWork(
  dayEvents: Array<{ eventType: string; timestamp: Date }>,
  settings: BreakSettings,
  capAtNow = false,
): DayWorkResult {
  const hasCheckIn = dayEvents.some((e) => e.eventType === 'checked-in');
  if (!hasCheckIn) {
    return { workedHours: 0, status: 'absent', hasCheckIn: false };
  }
  const hasCheckOut = dayEvents.some((e) => e.eventType === 'checked-out');

  let dayWorkMs = 0;
  let paidFrom: Date | null = null;
  const close = (at: number) => {
    if (paidFrom) dayWorkMs += Math.max(0, at - new Date(paidFrom).getTime());
    paidFrom = null;
  };
  for (const e of dayEvents) {
    if (e.eventType === 'checked-in') {
      if (!paidFrom) paidFrom = e.timestamp;
    } else if (e.eventType === 'checked-out' || (e.eventType === 'lunch-break' && settings.deductBreaks)) {
      close(new Date(e.timestamp).getTime());
    }
  }
  if (capAtNow) close(Date.now());

  return {
    workedHours: parseFloat((dayWorkMs / 3600000).toFixed(2)),
    status: hasCheckOut ? 'complete' : 'incomplete',
    hasCheckIn,
  };
}

/** Split total worked hours into regular (shift) and overtime buckets. */
export function splitRegularAndOvertime(
  workedHours: number,
  standardWorkHours: number,
  overtimeThreshold: number,
): { regularHours: number; overtimeHours: number } {
  if (workedHours <= 0) return { regularHours: 0, overtimeHours: 0 };
  const regularCap = Math.min(standardWorkHours, overtimeThreshold);
  if (workedHours <= regularCap) {
    return { regularHours: parseFloat(workedHours.toFixed(2)), overtimeHours: 0 };
  }
  if (workedHours <= overtimeThreshold) {
    return { regularHours: parseFloat(workedHours.toFixed(2)), overtimeHours: 0 };
  }
  return {
    regularHours: parseFloat(overtimeThreshold.toFixed(2)),
    overtimeHours: parseFloat((workedHours - overtimeThreshold).toFixed(2)),
  };
}
