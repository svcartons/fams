/** What the form asks, what it checks and how it is sent. The server checks it all again. */
export const EMAIL = 'svcartons2015@gmail.com';
export const WORKER_BANDS = ['Up to 25', '26 to 50', '51 to 100', '101 to 250', 'More than 250'];

/** In the order they appear, so the first one wrong is the one to go to. */
export const FIELDS = ['factory', 'city', 'workers', 'name', 'mobile', 'note'] as const;
export type Field = (typeof FIELDS)[number];
/** One tap each and never required: they prepare the call. The server knows the same lists. */
export const EXTRAS = [
  {name: 'attendance', label: 'How do you mark attendance now?', short: 'Attendance now', options: ['Paper register', 'Punch card', 'Fingerprint', 'Excel', 'Other']},
  {name: 'shifts', label: 'How many shifts a day?', short: 'Shifts a day', options: ['1', '2', '3 or more']},
  {name: 'pay', label: 'How do you pay workers?', short: 'Pay', options: ['Daily wage', 'Monthly salary', 'Piece rate', 'A mix']},
  {name: 'start', label: 'When do you want to start?', short: 'Start', options: ['This month', 'Next month', 'Just looking']},
  {name: 'callTime', label: 'Best time to call?', short: 'Best time to call', options: ['Morning', 'Afternoon', 'Evening']},
] as const;
export type Extra = (typeof EXTRAS)[number]['name'];
export type Answers = Record<Field | Extra, string>;
export const MESSAGES: Record<Field, string> = {
  name: 'Enter your name.',
  mobile: 'Enter a 10 digit mobile number.',
  factory: 'Enter the factory name.',
  city: 'Enter the city or town.',
  workers: 'Choose how many workers.',
  note: 'Keep this under 1,000 characters.',
};

/** One question on screen at a time. Each step lists the boxes it must get right before moving on. */
export const STEPS: {ask: string; checks: Field[]}[] = [
  {ask: 'What is your factory called?', checks: ['factory', 'city']},
  {ask: 'How many people come to work?', checks: ['workers']},
  {ask: 'How do you run it today?', checks: []},
  {ask: 'Who do we call?', checks: ['name', 'mobile', 'note']},
];

export const cleanMobile = (value: string) => value.replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
export const showMobile = (value: string) => cleanMobile(value).replace(/^(\d{5})(\d{5})$/, '$1 $2');

export function wrongFields(a: Answers): Field[] {
  const tooLong: Partial<Record<Field, number>> = {name: 80, factory: 120, city: 80, note: 1000};
  return FIELDS.filter(field => {
    if (field === 'mobile') return !/^[6-9]\d{9}$/.test(cleanMobile(a.mobile));
    if (a[field].length > (tooLong[field] ?? Infinity)) return true;
    return field !== 'note' && !a[field].trim();
  });
}

/** The same request as an email, for when it cannot be sent from here. */
export function asEmail(a: Answers): string {
  const body = [
    'Hello, I would like a FAMS pilot for our factory.', '',
    `Name: ${a.name}`, `Mobile: ${a.mobile}`, `Factory: ${a.factory}`, `City: ${a.city}`, `Workers: ${a.workers}`,
    ...EXTRAS.filter(q => a[q.name]).map(q => `${q.short}: ${a[q.name]}`),
    ...(a.note ? ['', a.note] : []),
  ].join('\r\n');
  return `mailto:${EMAIL}?subject=${encodeURIComponent('FAMS pilot')}&body=${encodeURIComponent(body)}`;
}

export type Result = {ok: true} | {ok: false; why: string; wrong?: Field[]};

/** The server can take up to a minute to wake, so the wait is long. `key` makes a second try safe. */
export async function send(a: Answers, key: string, website: boolean): Promise<Result> {
  if (!navigator.onLine) return {ok: false, why: 'You are offline. Connect to the internet and try again.'};
  try {
    const res = await fetch('/api/pilot', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...a, key, website}),
      signal: AbortSignal.timeout(80_000),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 201 && body?.ok) return {ok: true};
    if (res.status === 400 && body?.fields && !body.fields.key) return {ok: false, why: '', wrong: FIELDS.filter(f => f in body.fields)};
    if (res.status === 429) return {ok: false, why: 'Too many requests came from your network. Use email instead.'};
  } catch {
    /* no answer: the same message as a failed one */
  }
  return {ok: false, why: 'We could not save your request. Try again, or use email.'};
}

/** Wakes the server while the person types, so sending is quick. */
export const wake = () => void fetch('/api/health').catch(() => {});
