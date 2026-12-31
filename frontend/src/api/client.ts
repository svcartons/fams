const API_BASE = '/api';
const SESSION_TOKEN_KEY = 'fams_session_token';

type FetchJsonOptions = RequestInit & {
  redirectOnUnauthorized?: boolean;
  timeoutMs?: number;
};

export function getStoredSessionToken(): string | null {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    else sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    /* private mode */
  }
}

async function fetchJson<T>(endpoint: string, options?: FetchJsonOptions): Promise<T> {
  // Prefer HttpOnly cookie; also send Bearer JWT so Vercel→Render proxy sessions stay alive
  // if Set-Cookie is dropped. Kiosk uses the device token instead.
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...options?.headers,
  };

  const onKiosk = typeof window !== 'undefined' && window.location.pathname.startsWith('/kiosk');
  if (onKiosk) {
    const token = localStorage.getItem('fams_kiosk_token');
    if (token) {
      (headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
    }
  } else {
    const sessionToken = getStoredSessionToken();
    if (sessionToken && !(headers as Record<string, string>)['Authorization']) {
      (headers as Record<string, string>)['Authorization'] = `Bearer ${sessionToken}`;
    }
  }

  const { redirectOnUnauthorized = true, timeoutMs = 15_000, ...requestOptions } = options ?? {};
  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...(onKiosk && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    ...requestOptions,
    credentials: 'include',
    headers,
  });
  if (!response.ok) {
    if (response.status === 401 && redirectOnUnauthorized) {
      localStorage.removeItem('fams_user');
      setStoredSessionToken(null);
      window.dispatchEvent(new Event('fams:session-invalidated'));
      const publicPaths = ['/', '/login', '/setup', '/forgot-password', '/reset-password', '/confirm-email', '/kiosk', '/privacy'];
      if (!publicPaths.includes(window.location.pathname)) {
        window.location.href = '/login';
      }
    }
    const errorData = await response.json().catch(() => ({}));
    if (errorData.code === 'TWO_STEP_SETUP') window.dispatchEvent(new Event('fams:two-step-setup'));
    const error = new Error(errorData.error || `Request failed with status ${response.status}`) as Error & {
      code?: string;
      status?: number;
    };
    error.code = errorData.code;
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// --- Auth ---
export type AuthUser = {
  id: string;
  username: string;
  name: string;
  /** Where a forgotten-password link is sent */
  email?: string | null;
  role: string;
  avatarUrl?: string;
  hasSeenOnboarding?: boolean;
  hasPassword?: boolean;
  authProvider?: string;
  mfaEnabled?: boolean;
  mfaEnrollmentSuggested?: boolean;
  /** Only set when FAMS serves several companies */
  companyName?: string;
};

export const login = (username: string, password: string, otp?: string) =>
  fetchJson<{ token: string; user: AuthUser }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, otp }),
    redirectOnUnauthorized: false,
  });

export const googleLogin = (credential: string, otp?: string) =>
  fetchJson<{ token: string; user: AuthUser }>('/auth/google', {
    method: 'POST',
    body: JSON.stringify({ credential, otp }),
    redirectOnUnauthorized: false,
  });

/** Unlock a remote PWA/phone kiosk with an authorized Google admin account. */
export const kioskGooglePair = (credential: string) =>
  fetchJson<{ token: string }>('/auth/kiosk-google', {
    method: 'POST',
    body: JSON.stringify({ credential }),
  });

/** Set up a gate tablet with the company account. No session is created. */
export const kioskUnlock = (username: string, password: string, otp?: string) =>
  fetchJson<{ token: string; companyName?: string }>('/auth/kiosk-unlock', {
    method: 'POST',
    body: JSON.stringify({ username, password, otp }),
    redirectOnUnauthorized: false,
  });

export type PublicAuthConfig = {
  multiCompany?: boolean;
  signupOpen?: boolean;
  googleEnabled: boolean;
  googleClientId: string | null;
  siteName: string | null;
};

export const getAuthConfig = () =>
  fetchJson<PublicAuthConfig>('/auth/config', { redirectOnUnauthorized: false });

// Retained for kiosk pairing until that flow adopts the public auth config.
export const getGoogleClientId = () =>
  fetchJson<{ clientId: string | null }>('/auth/google-client-id', { redirectOnUnauthorized: false });

export const getSession = () =>
  fetchJson<{ user: AuthUser }>('/auth/session', { redirectOnUnauthorized: false });

export const logout = () =>
  fetchJson<{ message: string }>('/auth/logout', {
    method: 'POST',
    redirectOnUnauthorized: false,
  });

export const setupAdmin = (data: { username: string; password: string; name: string }) =>
  fetchJson<{ message: string }>('/auth/setup', {
    method: 'POST',
    body: JSON.stringify(data),
  });

export const signUp = (data: {
  companyName: string; name: string; mobile: string; username: string; password: string;
  shifts: Array<{ name: string; startTime: string; endTime: string; workers: number }>;
  lunchMinutes: number; weeklyOff: number[]; offDayPay: number | null; holidayPay: number | null; holidays: string[];
  answers: Record<string, string>;
}) =>
  fetchJson<{ message: string }>('/signup', {
    method: 'POST',
    body: JSON.stringify(data),
    redirectOnUnauthorized: false,
  });

export const completeOnboarding = () =>
  fetchJson<{ message: string }>('/auth/onboarding-complete', {
    method: 'POST',
  });

export const getUsers = () =>
  fetchJson<any[]>('/auth/users');

export const createUser = (data: any) =>
  fetchJson<any>('/auth/users', { method: 'POST', body: JSON.stringify(data) });

export const updateUser = (id: string, data: any) =>
  fetchJson<any>(`/auth/users/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const deleteUser = (id: string) =>
  fetchJson<any>(`/auth/users/${id}`, { method: 'DELETE' });

export const changePassword = async (data: any) => {
  const res = await fetchJson<any>('/auth/change-password', { method: 'POST', body: JSON.stringify(data) });
  // The old session ends with the old password: keep the fresh one the server sent
  if (res?.token) setStoredSessionToken(res.token);
  return res;
};

/** Sends a link to the new address. It is saved once that link is opened. */
export const startEmailChange = (email: string, currentPassword: string) =>
  fetchJson<{ email: string }>('/auth/email', { method: 'POST', body: JSON.stringify({ email, currentPassword }), redirectOnUnauthorized: false });

export const setupMfa = () =>
  fetchJson<{ secret: string; otpauthUrl: string }>('/auth/mfa/setup', { method: 'POST' });

export const enableMfa = (otp: string) =>
  fetchJson<{ message: string }>('/auth/mfa/enable', {
    method: 'POST',
    body: JSON.stringify({ otp }),
  });

export const disableMfa = (otp: string) =>
  fetchJson<{ message: string }>('/auth/mfa/disable', { method: 'POST', body: JSON.stringify({ otp }) });

// --- Workers ---
export interface Shift {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  capacity: number;
}

export interface Worker {
  id: string;
  employeeCode: string;
  name: string;
  email?: string;
  phone?: string;
  department: string;
  role: string;
  /** Not sent to someone who may not see salaries */
  dailyWage?: number;
  overtimeRate?: number;
  shiftId?: string | null;
  shift?: Shift;
  isActive: boolean;
  avatarPhoto?: string | null;
  user?: { username: string, role: string } | null;
  hasFace?: boolean;
  check?: WorkerCheck | null;
}

export type IdType = 'aadhaar' | 'voter' | 'driving' | 'other';
/** What was confirmed about a worker. Never an ID number or a picture of the card. */
export interface WorkerCheck {
  agreedOn: string | null;
  agreedBy: string | null;
  adult: boolean;
  idType: IdType | null;
  idCheckedBy: string | null;
  idCheckedAt: string | null;
}

export const saveWorkerCheck = (employeeCode: string, data: { agreedOn?: string; adult?: true; idType?: IdType; idMatches?: true }) =>
  fetchJson<WorkerCheck>(`/workers/${employeeCode}/check`, { method: 'PUT', body: JSON.stringify(data) });

export const getWorkers = () => fetchJson<Worker[]>('/workers');

export const createWorker = (data: Partial<Worker>) =>
  fetchJson<Worker>('/workers', { method: 'POST', body: JSON.stringify(data) });

export const updateWorker = (employeeCode: string, data: Partial<Worker>) =>
  fetchJson<Worker>(`/workers/${employeeCode}`, { method: 'PUT', body: JSON.stringify(data) });

export const deleteWorker = (employeeCode: string) =>
  fetchJson<{ message: string }>(`/workers/${employeeCode}`, { method: 'DELETE' });

export const registerFace = (
  employeeCode: string,
  faceDescriptor: number[] | number[][],
  avatarPhoto?: string,
) =>
  fetchJson<{ message: string; samples?: number }>(`/workers/${employeeCode}/face`, {
    method: 'PATCH',
    body: JSON.stringify({ faceDescriptor, avatarPhoto }),
  });

export const getFaceDescriptors = () =>
  fetchJson<
    Array<{
      employeeCode: string;
      name: string;
      descriptor: number[];
      descriptors?: number[][];
    }>
  >('/workers/faces');

// --- Attendance ---
export type PunchEvidenceFields = {
  snapshot?: string;
  livenessAttempts?: number;
  matchDistance?: number;
  threshold?: number;
  livenessEnabled?: boolean;
};

export const reportLivenessFailed = (body: { employeeCode: string; reason: string; snapshot?: string; occurredAt?: string }) =>
  fetchJson<{ ok: boolean }>('/attendance/liveness-failed', { method: 'POST', body: JSON.stringify(body) });

export const logAttendance = (data: { employeeCode: string; eventType: string; method?: string; confidence?: number; clientEventId?: string; occurredAt?: string } & PunchEvidenceFields) =>
  fetchJson<any>('/attendance', {
    method: 'POST',
    body: JSON.stringify(data),
  }).then(result => ({ ...result, online: true, result }));

export type BulkSyncEvent = {
  employeeCode: string;
  eventType: string;
  method?: string;
  confidence?: number | null;
  timestamp: string;
  clientEventId: string;
  deviceSequence?: number | null;
} & PunchEvidenceFields;

export const bulkSyncAttendance = (events: BulkSyncEvent[]) =>
  fetchJson<{
    merged: number;
    skipped: number;
    failed: number;
    total: number;
    results: Array<{
      index: number;
      clientEventId?: string;
      employeeCode: string;
      status: 'merged' | 'skipped' | 'rejected' | 'failed';
      reason?: string;
    }>;
  }>('/attendance/bulk-sync', {
    method: 'POST',
    body: JSON.stringify({ events }),
  });

export type DeviceHealthRecord = {
  id: string;
  name: string;
  lastSeenAt: string | null;
  pendingQueueSize: number;
  networkQuality: string | null;
};

export const reportDeviceHealth = (body: { deviceId: string; name: string; pendingQueueSize: number; syncProblem: boolean }) =>
  fetchJson<{ ok: boolean }>('/device-health', { method: 'POST', body: JSON.stringify(body), timeoutMs: 10_000 });

export const getDeviceHealth = () =>
  fetchJson<{ devices: DeviceHealthRecord[]; checkedAt: string }>('/device-health');


// BUG-15: lastEvent is now an ISO string returned from the server;
// format it on the client side to respect the user's timezone.
export interface LiveWorker {
  id: string;
  name: string;
  department: string;
  role: string;
  status: 'checked-in' | 'tea-break' | 'lunch-break' | 'checked-out' | 'absent';
  /** No punch, but the shift is not over: late or still to come, not absent */
  notInYet?: boolean;
  /** Not in and not expected: a holiday, or a full day's leave */
  off?: 'holiday' | 'leave' | null;
  lastEvent: string | null; // ISO timestamp string
  method: string;
  duration: string;
  durationMins: number;
  avatarPhoto?: string | null;
  /** Checked in after the shift start plus the grace minutes */
  late?: boolean;
  lateMinutes?: number;
  /** Checked out before the shift end minus the early-checkout minutes */
  leftEarly?: boolean;
  earlyMinutes?: number;
}

export const getLiveStatus = () => fetchJson<LiveWorker[]>('/attendance/live');

// --- Dashboard ---
export interface DashboardData {
  kpi: {
    total: number;
    present: number;
    absent: number;
    onBreak: number;
    checkedOut: number;
    missedPunchCount?: number;
    workDate?: string;
  };
  alerts: Array<{ type: string; message: string }>;
  missedPunchWorkers?: Array<{ employeeCode: string; name: string }>;
  pendingCorrections?: number;
  /** Each worker's status, when asked for with the rest */
  people?: LiveWorker[];
  shifts: Array<{ name: string; startTime: string; endTime: string; present: number; capacity: number }>;
  recentActivity: Array<{ time: string; worker: string; action: string; type: string }>;
  /** What a new company still has to do. */
  setup?: { hasWorkers: boolean; hasFaces: boolean; hasScans: boolean };
}

export const getDashboard = () => fetchJson<DashboardData>('/dashboard?people=1');

// --- Corrections ---
export interface Correction {
  id: string;
  employeeCode: string;
  worker: { name: string; employeeCode: string };
  requestedBy: string;
  reason: string;
  eventType: string;
  originalTime: string | null;
  correctedTime: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export const getCorrections = () => fetchJson<Correction[]>('/corrections');
export const getCorrectionCount = () => fetchJson<{ pending: number }>('/corrections/count');

export const submitCorrection = (data: {
  employeeCode: string;
  requestedBy: string;
  reason: string;
  eventType: string;
  originalTime?: string;
  correctedTime?: string;
  /** The check-in this check-out closes, when added from the review card */
  closesEventId?: string;
  applyNow?: boolean;
}) =>
  fetchJson<Correction>('/corrections', {
    method: 'POST',
    body: JSON.stringify(data),
  });

export const approveCorrection = (id: string, approvedBy: string) =>
  fetchJson<Correction>(`/corrections/${id}/approve`, {
    method: 'PATCH',
    body: JSON.stringify({ approvedBy }),
  });

export const rejectCorrection = (id: string, rejectedBy: string) =>
  fetchJson<Correction>(`/corrections/${id}/reject`, {
    method: 'PATCH',
    body: JSON.stringify({ rejectedBy }),
  });

// --- Audit Logs ---
export interface AuditLog {
  id: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  ipAddress: string;
  createdAt: string;
}

export const getAuditLogs = (search?: string) =>
  fetchJson<AuditLog[]>(`/audit${search ? `?search=${encodeURIComponent(search)}` : ''}`);

// --- Daily Report ---
export interface DailyRecord {
  employeeCode: string;
  name: string;
  department: string;
  checkIn: string;
  teaBreak: string;
  lunchBreak: string;
  checkOut: string;
  totalPresence: string;
  netWork: string;
  status: 'complete' | 'incomplete' | 'absent';
  /** Not absent: a holiday, or a full day's leave */
  off?: 'holiday' | 'leave' | null;
  isActive: boolean;
  /** Hours an administrator set for the day; pay uses these instead of the punches */
  overrideHours?: number | null;
  late?: boolean;
  lateMinutes?: number;
  leftEarly?: boolean;
  earlyMinutes?: number;
}

export interface DailyReportData {
  date: string;
  summary: {
    total: number;
    complete: number;
    incomplete: number;
    absent: number;
    present?: number;
    attendancePct?: number;
  };
  records: DailyRecord[];
}

export const getDailyReport = (date?: string) =>
  fetchJson<DailyReportData>(`/report/daily${date ? `?date=${date}` : ''}`);

export interface MonthDaySummary {
  date: string;
  total: number;
  present: number;
  complete: number;
  incomplete: number;
  absent: number;
  attendancePct: number;
}

export interface MonthSummaryData {
  month: string;
  days: MonthDaySummary[];
}

export const getMonthSummary = (month?: string) =>
  fetchJson<MonthSummaryData>(`/report/month-summary${month ? `?month=${month}` : ''}`);

export interface WorkerSummary {
  finalized?: boolean;
  warning?: string | null;
  employeeCode: string;
  name: string;
  month: string;
  daysPresent: number;
  daysIncomplete: number;
  daysAbsent: number;
  /** Not sent to someone who may not see salaries */
  monthlySalary?: number;
  totalRegularHours: number;
  totalOvertimeHours: number;
  liveStatus: string;
}

export const getWorkerSummary = (employeeCode: string, month?: string) =>
  fetchJson<WorkerSummary>(`/workers/${employeeCode}/summary${month ? `?month=${month}` : ''}`);

// --- Salary advances ---
export interface Advance {
  id: string;
  employeeCode: string;
  name: string;
  date: string;
  amount: number;
  monthlyDeduction: number | null;
  takeFrom: 'salary' | 'ot';
  note: string | null;
  repaid: number;
  owed: number;
  /** what the worker said when last shown it, or null if never asked */
  answer: { agreed: boolean; at: string } | null;
}
export type AdvanceCut = { monthly: number; once: number };
export type AdvanceAnswerRecord = {
  agreed: boolean;
  at: string;
  amount: number;
  monthlyDeduction: number | null;
  takeFrom: 'salary' | 'ot';
  totalOwed: number;
  /** all open advances together; null when only one was open */
  cut: AdvanceCut | null;
  language: string;
  liveCheck: boolean;
  askedBy: string | null;
  image: string | null;
};

export const getAdvances = () => fetchJson<Advance[]>('/advances');
export const addAdvance = (data: {
  employeeCode: string;
  amount: number;
  monthlyDeduction: number | null;
  takeFrom: 'salary' | 'ot';
  date: string;
  note: string;
}) => fetchJson<Advance>('/advances', { method: 'POST', body: JSON.stringify(data) });
export const removeAdvance = (id: string) =>
  fetchJson<{ message: string }>(`/advances/${id}`, { method: 'DELETE' });
export const answerAdvance = (
  id: string,
  data: { agreed: boolean; totalOwed: number; cut: AdvanceCut | null; language: string; confidence: number | null; liveCheck: boolean; snapshot: string | undefined }
) => fetchJson<{ agreed: boolean; at: string }>(`/advances/${id}/answer`, { method: 'POST', body: JSON.stringify(data) });
export const getAdvanceAnswer = (id: string) => fetchJson<AdvanceAnswerRecord>(`/advances/${id}/answer`);

// --- Festival plan ---
export type FestivalAnswer = { going: boolean; lastDay: string | null; backDay: string | null };
export type FestivalPlan = { id: string; name: string; askFrom: string; closedFrom: string; closedTo: string; needed: number };
export type FestivalWorker = {
  employeeCode: string;
  name: string;
  department: string;
  phone: string | null;
  answer: FestivalAnswer | null;
  /** Checked in, or was given hours, after the factory opened again */
  returned: boolean;
};
export type FestivalData =
  | { today: string; plan: null; workerCount: number }
  | {
      today: string;
      plan: FestivalPlan;
      days: { date: string; closed: boolean }[];
      /** Closed days that are not in the holiday calendar */
      holidaysToAdd?: string[];
      lastDays: string[];
      backDays: string[];
      workers: FestivalWorker[];
    };
/** What the kiosk asks after a check-in. No plan means nothing to ask. */
export type FestivalQuestion =
  | { plan: null }
  | { plan: { id: string; name: string }; lastDays: string[]; backDays: string[]; answer: FestivalAnswer | null };

export const getFestival = () => fetchJson<FestivalData>('/festival');
export const startFestivalPlan = (data: { name: string; askFrom: string; closedFrom: string; closedTo: string; needed: number }) =>
  fetchJson<{ ok: true }>('/festival/plan', { method: 'POST', body: JSON.stringify(data) });
export const setFestivalNeeded = (planId: string, needed: number) =>
  fetchJson<{ needed: number }>(`/festival/plan/${planId}`, { method: 'PATCH', body: JSON.stringify({ needed }) });
export const endFestivalPlan = (planId: string) => fetchJson<{ ok: true }>(`/festival/plan/${planId}/end`, { method: 'POST' });
export const setFestivalAnswer = (planId: string, employeeCode: string, answer: Partial<FestivalAnswer>) =>
  fetchJson<{ answer: FestivalAnswer }>(`/festival/plan/${planId}/workers/${encodeURIComponent(employeeCode)}`, { method: 'PUT', body: JSON.stringify(answer) });
export const getFestivalQuestion = (employeeCode: string) =>
  fetchJson<FestivalQuestion>(`/festival/question?employeeCode=${encodeURIComponent(employeeCode)}`);
export const answerFestivalQuestion = (data: { planId: string; employeeCode: string } & FestivalAnswer) =>
  fetchJson<{ answer: FestivalAnswer }>('/festival/answer', { method: 'POST', body: JSON.stringify(data) });

// --- Salary Report ---
// --- Leave and holidays ---
export type Holiday = { date: string; name: string; paid: boolean };
export type LeaveDay = { id: string; employeeCode: string; name: string; date: string; size: number; /** How much of the day is paid */ paid: number; note: string | null; by: string | null };
export type LeaveData = {
  today: string;
  year: string;
  allowance: number;
  weeklyOffDays: number[];
  holidays: Holiday[];
  /** Months whose pay is closed */
  closed: { from: string; to: string }[];
  workers: { employeeCode: string; name: string; department: string; used: number; left: number }[];
  leave: LeaveDay[];
};
export type LeaveInput = { employeeCode: string; from: string; to: string; half: boolean; paid: boolean; note?: string };
export type LeavePreview = { days: number; paid: number; unpaid: number; left: number; skipped: { date: string; why: 'weekly-off' | 'holiday' }[] };

export const getLeave = (year?: string) => fetchJson<LeaveData>(`/leave${year ? `?year=${year}` : ''}`);
export const previewLeave = (data: LeaveInput) => fetchJson<LeavePreview>('/leave', { method: 'POST', body: JSON.stringify({ ...data, preview: true }) });
export const recordLeave = (data: LeaveInput) => fetchJson<LeavePreview>('/leave', { method: 'POST', body: JSON.stringify(data) });
export const removeLeave = (ids: string[]) => fetchJson<{ removed: number }>('/leave/remove', { method: 'POST', body: JSON.stringify({ ids }) });
export const saveHoliday = ({ date, ...data }: Holiday) => fetchJson<{ ok: true }>(`/leave/holidays/${date}`, { method: 'PUT', body: JSON.stringify(data) });
/** Adds several days at once; days that are already holidays are left alone. */
export const addHolidays = (data: { dates: string[]; name: string; paid: boolean }) => fetchJson<{ added: number }>('/leave/holidays', { method: 'POST', body: JSON.stringify(data) });
export const removeHoliday = (date: string) => fetchJson<{ ok: true }>(`/leave/holidays/${date}`, { method: 'DELETE' });
export const savePaidLeaveDays = (days: number) => fetchJson<{ ok: true }>('/leave/allowance', { method: 'PUT', body: JSON.stringify({ days }) });

// --- Bonus and deductions ---
export type PayItemKind = 'bonus' | 'deduction';
export type PayItem = { id: string; kind: PayItemKind; amount: number; reason: string };
export const addPayItem = (data: PayItem & { employeeCode: string; month: string }) => fetchJson<{ ok: true }>('/pay-items', { method: 'POST', body: JSON.stringify(data) });
export const removePayItem = (id: string) => fetchJson<{ ok: true }>(`/pay-items/${id}`, { method: 'DELETE' });

export interface SalaryRecord {
  employeeCode: string;
  name: string;
  department: string;
  role: string;
  dailyWage: number;
  overtimeRate: number;
  daysPresent: number;
  incompleteDays?: number;
  totalRegularHours?: number;
  baseSalary: number;
  overtimeHours: number;
  overtimePay: number;
  paidHolidays?: number;
  holidayPay?: number;
  leaveDays?: number;
  paidLeaveDays?: number;
  leavePay?: number;
  salary: number; // Gross payout
  tax?: number;
  net?: number;
  payItems?: PayItem[];
  bonus?: number;
  deductions?: number;
  advanceDeducted?: number;
  finalPay?: number;
  advanceOwed?: number;
  isActive: boolean;
  dailyBreakdown: Array<{
    date: string;
    hours: number;
    regularHours: number;
    overtimeHours: number;
    regularPay: number;
    overtimePay: number;
    dayPay: number;
    tax?: number;
    net?: number;
    status: 'complete' | 'incomplete' | 'absent' | 'holiday' | 'leave';
    isOverridden: boolean;
  }>;
}

export interface SalaryReportData {
  month: string;
  from?: string;
  to?: string;
  currency?: string;
  totalPayout: number;
  totalTax?: number;
  totalNet?: number;
  totalAdvance?: number;
  totalFinal?: number;
  incompleteDayCount?: number;
  /** Days in the period, up to today, that are not a weekly off or holiday */
  workingDays?: number;
  finalized?: boolean;
  warning?: string | null;
  finalizedAt?: string | null;
  finalizedExportId?: string | null;
  records: SalaryRecord[];
}

export const getSalaryReport = (month?: string) =>
  fetchJson<SalaryReportData>(`/report/salary${month ? `?month=${month}` : ''}`);

export const saveSalaryOverride = (data: {
  employeeCode: string;
  date: string;
  hours?: number;
  regularHours?: number;
  overtimeHours?: number;
  reason?: string;
}) =>
  fetchJson<any>('/report/salary/override', {
    method: 'POST',
    body: JSON.stringify(data),
  });

/** Marks workers present for a full shift with no overtime on one day (admin only). */
export const markWorkersPresent = (data: { date: string; employeeCodes: string[]; reason: string }) =>
  fetchJson<{ date: string; marked: number }>('/report/salary/override/bulk', {
    method: 'POST',
    body: JSON.stringify(data),
  });

export const clearSalaryOverride = (data: { employeeCode: string; date: string }) =>
  fetchJson<any>('/report/salary/override', {
    method: 'DELETE',
    body: JSON.stringify(data),
  });

// --- System Settings ---
export interface SystemSettings {
  teaBreakDuration: string;
  lunchBreakDuration: string;
  breakOvertimeAlert: string;
  overtimeThreshold: string;
  deductBreaks: string;
  perm_supervisor_salary_view: string;
  perm_supervisor_worker_view: string;
  perm_supervisor_worker_delete: string;
  perm_supervisor_correction_approve: string;
  ai_threshold: string;

  // Operational Rules
  gracePeriod?: string;
  earlyCheckout?: string;
  maxConsecutiveDays?: string;
  autoBreakLog?: string;
  weekendMultiplier?: string;
  holidayMultiplier?: string;
  nightDiffRate?: string;
  nightDiffStart?: string;
  weekendOT?: string;
  weekly_off_days?: string;
  holidayPay?: string;
  nightDiff?: string;

  // Shift Configuration
  shiftBufferTime?: string;
  minRestBetweenShifts?: string;
  shiftSwapApproval?: string;
  autoAssignOverflow?: string;
  shiftCapacityAlertPct?: string;
  shiftCapacityAlerts?: string;

  // Supervisor Permissions
  perm_supervisor_enroll_workers?: string;
  perm_supervisor_manage_shifts?: string;
  perm_supervisor_export_payroll?: string;
  perm_supervisor_view_analytics?: string;
  perm_supervisor_send_notifications?: string;
  perm_supervisor_manage_holidays?: string;
  perm_supervisor_view_audit?: string;
  perm_supervisor_leave?: string;
  perm_supervisor_pay_items?: string;
  perm_supervisor_kiosk_config?: string;

  // AI & Kiosk
  ai_model?: string;
  ai_scan_interval?: string;
  ai_auto_retry?: string;
  ai_model_cache_mb?: string;
  ai_landmarks?: string;
  ai_liveness?: string;
  ai_liveness_enabled?: string;
  snapshot_retention_days?: string;
  notif_spoof_attempt?: string;
  ai_rfid_fallback?: string;
  ai_multiface_alert?: string;
  kiosk_camera_res?: string;
  kiosk_idle_timeout?: string;
  kiosk_screen_off_min?: string;
  kiosk_ir_mode?: string;
  kiosk_offline_mode?: string;

  // Biometric & Enrollment
  bio_enrollment_samples?: string;
  bio_reenrollment_days?: string;
  bio_retention_days?: string;
  bio_auto_delete?: string;
  bio_audit_access?: string;
  bio_supervisor_enroll?: string;

  // Security & Auth
  sec_jwt_expiry?: string;
  sec_refresh_expiry?: string;
  sec_lockout_attempts?: string;
  sec_lockout_duration?: string;
  sec_password_min_len?: string;
  sec_password_expiry?: string;
  sec_mfa_enabled?: string;
  sec_network_lock?: string;
  sec_session_log?: string;
  sec_force_https?: string;
  sec_cors_origin?: string;
  sec_ip_list?: string;
  sec_kiosk_token?: string;

  // Notifications & Alerts
  notif_channel?: string;
  notif_email?: string;
  notif_sms?: string;
  notif_webhook_url?: string;
  notif_digest_freq?: string;
  notif_quiet_hours?: string;
  notif_quiet_start?: string;
  notif_quiet_end?: string;
  notif_overtime_alert?: string;
  notif_missed_punch?: string;
  notif_login_failed?: string;
  notif_enrollment?: string;
  notif_payroll_ready?: string;
  notif_low_capacity?: string;
  notif_capacity_pct?: string;

  // Payroll & Export
  payroll_format?: string;
  payroll_period?: string;
  payroll_rounding?: string;
  payroll_currency?: string;
  payroll_tax_rate?: string;
  payroll_deduct_breaks?: string;
  payroll_include_overtime?: string;
  payroll_encrypt?: string;
  payroll_auto_export?: string;
  payroll_export_time?: string;

  // System & Network
  sys_backup_freq?: string;
  sys_backup_retention?: string;
  sys_log_level?: string;
  sys_compression?: string;
  sys_rate_limit_window?: string;
  sys_rate_limit_max?: string;
  sys_db_url?: string;

  // Audit & Compliance
  audit_retention_days?: string;
  audit_immutable?: string;
  audit_gdpr_mode?: string;
  audit_export_enabled?: string;
  audit_data_residency?: string;

  [key: string]: string | undefined;
}

export interface SystemInfo {
  dbVersion: string;
  nodeVersion: string;
  uptime: number;
  dbStorageUsed: string;
  counts: {
    users: number;
    workers: number;
    attendanceEvents: number;
    corrections: number;
    auditLogs: number;
    shifts: number;
  };
}

export interface PayrollExportRecord {
  id: string;
  period: string;
  generatedAt: string;
  format: string;
  workerCount: number;
  status: string;
  finalizedAt?: string | null;
  from?: string;
  to?: string;
  incompleteDayCount?: number;
  totalPayout?: number;
  totalNet?: number;
}

export const getSettings = () => fetchJson<SystemSettings>('/settings', { timeoutMs: 45_000 });

export type NetworkAddress = { address: string; network: string | null; at?: string };
export const getNetworks = () =>
  fetchJson<{ here: NetworkAddress; tablet: NetworkAddress | null; refused: NetworkAddress | null }>('/settings/networks');

export const saveSettings = (data: SystemSettings) => fetchJson<any>('/settings', { method: 'PUT', body: JSON.stringify(data) });

export const factoryReset = () => fetchJson<any>('/settings/factory-reset', { method: 'POST' });

export const getSystemInfo = () => fetchJson<SystemInfo>('/settings/system-info');

export const purgeDescriptors = () => fetchJson<{ message: string }>('/settings/purge-descriptors', { method: 'POST' });

export const purgeAudit = () => fetchJson<{ message: string }>('/settings/purge-audit', { method: 'POST' });

export const getPayrollExports = () => fetchJson<PayrollExportRecord[]>('/settings/payroll-exports');

export const createPayrollExport = (data: {
  period?: string;
  month?: string;
  from?: string;
  to?: string;
  format?: string;
  finalize?: boolean;
}) =>
  fetchJson<PayrollExportRecord>('/settings/payroll-exports', {
    method: 'POST',
    body: JSON.stringify({ format: 'csv', finalize: true, ...data }),
  });

export const unfinalizePayrollExport = (exportId: string) =>
  fetchJson<PayrollExportRecord>(`/settings/payroll-exports/${exportId}/unfinalize`, {
    method: 'POST',
  });

export const downloadPayrollExport = async (exportId: string) => {
  const token = localStorage.getItem('fams_token');
  const response = await fetch(`${API_BASE}/settings/payroll-exports/${exportId}/download`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error('Download failed');
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match?.[1] || `payroll_export_${exportId}.csv`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

export const regenerateKioskToken = () =>
  fetchJson<{ token: string }>('/settings/regenerate-kiosk-token', { method: 'POST' });

export const exportAuditArchive = async () => {
  const token = localStorage.getItem('fams_token');
  const response = await fetch(`${API_BASE}/settings/audit-export`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error('Audit export failed');
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `fams_audit_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

// --- Shifts ---
export const getShifts = () => fetchJson<Shift[]>('/shifts');

export const createShift = (data: Omit<Shift, 'id'>) =>
  fetchJson<Shift>('/shifts', { method: 'POST', body: JSON.stringify(data) });

export const updateShift = (id: string, data: Partial<Omit<Shift, 'id'>>) =>
  fetchJson<Shift>(`/shifts/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const deleteShift = (id: string) =>
  fetchJson<{ message: string; workersUnassigned: number }>(`/shifts/${id}`, { method: 'DELETE' });


export type ReviewPending = {
  monthClosed: boolean;
  eventId: string;
  workerId: string;
  workerName: string;
  employeeCode: string;
  eventType: string;
  timestamp: string;
  device: string | null;
  reasons: string[];
  snapshotId: string | null;
  missingCheckout: boolean;
  checkoutPending: boolean;
  shiftEndsAt: string | null;
};
export type ReviewRefused = { snapshotId: string; employeeCode: string | null; workerName: string | null; takenAt: string };

export const getReviewQueue = () => fetchJson<{ pending: ReviewPending[]; refused: ReviewRefused[]; canApply: boolean }>('/review');
export const getReviewCount = () => fetchJson<{ pending: number }>('/review/count');
export const getSnapshot = (id: string) => fetchJson<{ image: string }>(`/review/snapshot/${encodeURIComponent(id)}`);
export const getReferencePhoto = (workerId: string) => fetchJson<{ image: string | null }>(`/review/reference/${encodeURIComponent(workerId)}`);
export const acceptPunch = (eventId: string) => fetchJson<{ ok: boolean }>(`/review/${encodeURIComponent(eventId)}/accept`, { method: 'POST' });
export const rejectPunch = (eventId: string, reason: string) =>
  fetchJson<{ ok: boolean }>(`/review/${encodeURIComponent(eventId)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) });
