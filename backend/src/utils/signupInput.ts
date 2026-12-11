/** The answers on the sign-up form, checked and turned into shifts and settings. No database access. */
import { ONBOARDING_QUESTIONS } from './onboardingQuestions';

export type Signup = {
  companyName: string;
  adminName: string;
  mobile: string;
  username: string;
  password: string;
  shifts: Array<{ name: string; startTime: string; endTime: string; capacity: number }>;
  settings: Record<string, string>;
  /** Optional answers, keyed as in ONBOARDING_QUESTIONS. */
  answers: Record<string, string>;
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class Invalid extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Invalid(message);
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const whole = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const multiplier = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  check(typeof v === 'number' && v >= 1 && v <= 5, 'Extra pay must be between 1 and 5 times the daily wage.');
  return v;
};

function read(body: any): Signup {
  check(body && typeof body === 'object', 'Fill in the form.');
  const companyName = text(body.companyName);
  check(companyName.length >= 2 && companyName.length <= 80, 'Enter your company name.');
  const adminName = text(body.name);
  check(adminName.length >= 1 && adminName.length <= 80, 'Enter your name.');
  const mobile = text(body.mobile).replace(/[\s-]/g, '').replace(/^\+91/, '');
  check(/^[6-9]\d{9}$/.test(mobile), 'Enter a 10 digit mobile number.');
  const username = text(body.username);
  check(/^[a-z0-9._-]{3,30}$/i.test(username), 'The username must be 3 to 30 letters, numbers, dots or dashes.');
  const password = typeof body.password === 'string' ? body.password : '';
  check(password.length >= 12 && Buffer.byteLength(password) <= 72, 'The password must be 12 to 72 characters.');

  check(Array.isArray(body.shifts) && body.shifts.length >= 1 && body.shifts.length <= 6, 'Add 1 to 6 shifts.');
  const shifts = body.shifts.map((s: any) => {
    const name = text(s?.name);
    check(name && name.length <= 40, 'Give each shift a name.');
    check(CLOCK.test(s.startTime) && CLOCK.test(s.endTime) && s.startTime !== s.endTime, `Enter a start and end time for the ${name} shift.`);
    check(whole(s.workers, 1, 10000), `Enter the number of workers on the ${name} shift.`);
    return { name, startTime: s.startTime, endTime: s.endTime, capacity: s.workers };
  });

  check(whole(body.lunchMinutes, 0, 120), 'Paid lunch must be 0 to 120 minutes.');
  const weeklyOff: unknown = body.weeklyOff;
  check(Array.isArray(weeklyOff) && weeklyOff.length <= 2 && weeklyOff.every((d) => whole(d, 0, 6)), 'Choose up to two weekly off days.');
  const offDayPay = multiplier(body.offDayPay);
  const holidayPay = multiplier(body.holidayPay);
  const holidays: unknown = body.holidays ?? [];
  check(
    Array.isArray(holidays) && holidays.length <= 60 &&
      holidays.every((d) => typeof d === 'string' && DATE.test(d) && !Number.isNaN(Date.parse(d))),
    'Enter each holiday as a date.',
  );

  const given: unknown = body.answers ?? {};
  check(typeof given === 'object' && given !== null && !Array.isArray(given), 'Fill in the form.');
  const answers: Record<string, string> = {};
  for (const [key, question] of Object.entries(ONBOARDING_QUESTIONS)) {
    const answer = text((given as Record<string, unknown>)[key]);
    check(answer.length <= 300, `Keep the answer to "${question}" under 300 characters.`);
    if (answer) answers[key] = answer;
  }

  return {
    answers,
    companyName, adminName, mobile, username, password, shifts,
    settings: {
      lunchBreakDuration: String(body.lunchMinutes),
      weekly_off_days: [...new Set(weeklyOff as number[])].sort().join(','),
      weekendOT: String(offDayPay !== null),
      ...(offDayPay !== null && { weekendMultiplier: String(offDayPay) }),
      holidayPay: String(holidayPay !== null),
      ...(holidayPay !== null && { holidayMultiplier: String(holidayPay) }),
      holiday_calendar: JSON.stringify([...new Set(holidays as string[])].sort()),
      // Net pay is the full pay unless the company turns deductions on
      payroll_tax_rate: '0',
    },
  };
}

export function readSignup(body: unknown): { value?: Signup; error?: string } {
  try {
    return { value: read(body) };
  } catch (err) {
    if (err instanceof Invalid) return { error: err.message };
    throw err;
  }
}
