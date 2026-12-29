/** Every word on a payslip, in English and Hindi, and how money, dates and times read. No browser access. */
import type { DayMark, LineKind } from './api';

export type Lang = 'en' | 'hi';
export type Mark = Exclude<DayMark, ''>;

type Words = {
  payslip: string; workerNumber: string; department: string; shift: string; to: string; toPay: string;
  attendance: string; earned: string; quantity: string; rate: string; amount: string; totalEarned: string;
  takenOff: string; totalTaken: string; advance: string; owedBefore: string; stillOwed: string;
  leave: string; usedThisMonth: string; leftThisYear: string; signWorker: string; signFactory: string;
  wrong: string; madeWith: string;
  days: (n: number) => string; hours: (n: number) => string;
  lines: Record<LineKind, string>;
  marks: Record<Mark, [letter: string, meaning: string]>;
  weekdays: string[]; months: string[];
};

export const WORDS: Record<Lang, Words> = {
  en: {
    payslip: 'Payslip', workerNumber: 'Worker number', department: 'Department', shift: 'Shift', to: 'to', toPay: 'To pay',
    attendance: 'Attendance', earned: 'Earned', quantity: 'Days or hours', rate: 'Rate', amount: 'Amount', totalEarned: 'Total earned',
    takenOff: 'Taken off', totalTaken: 'Total taken off', advance: 'Advance', owedBefore: 'Owed before this month’s pay', stillOwed: 'Still owed',
    leave: 'Leave', usedThisMonth: 'Taken this month', leftThisYear: 'Paid days left this year',
    signWorker: 'Worker’s signature or thumb mark, and date', signFactory: 'For the factory, and date',
    wrong: 'Something wrong? Tell your supervisor.', madeWith: 'Made with FAMS',
    days: (n) => `${n} ${n === 1 ? 'day' : 'days'}`, hours: (n) => `${n} ${n === 1 ? 'hour' : 'hours'}`,
    lines: { fullDays: 'Wages, full days', partDays: 'Wages, part days', offDays: 'Work on weekly off or holiday', holiday: 'Paid holiday', leave: 'Paid leave', overtime: 'Overtime', bonus: 'Bonus', tax: 'Tax', advance: 'Advance taken back', deduction: 'Deduction' },
    marks: { P: ['P', 'Present'], h: ['½', 'Half day worked, half day leave'], L: ['L', 'Paid leave'], U: ['U', 'Unpaid leave'], H: ['H', 'Paid holiday'], N: ['N', 'Holiday, not paid'], W: ['W', 'Weekly off'], A: ['A', 'Absent'], M: ['?', 'Check-out missing'] },
    weekdays: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  },
  hi: {
    payslip: 'वेतन पर्ची', workerNumber: 'कामगार नंबर', department: 'विभाग', shift: 'शिफ्ट', to: 'से', toPay: 'देय राशि',
    attendance: 'हाज़िरी', earned: 'कमाई', quantity: 'दिन या घंटे', rate: 'दर', amount: 'राशि', totalEarned: 'कुल कमाई',
    takenOff: 'कटौती', totalTaken: 'कुल कटौती', advance: 'एडवांस', owedBefore: 'इस महीने के वेतन से पहले बाकी', stillOwed: 'अभी बाकी',
    leave: 'छुट्टी', usedThisMonth: 'इस महीने ली', leftThisYear: 'इस साल बची सवेतन छुट्टी',
    signWorker: 'कामगार के हस्ताक्षर या अंगूठा, और तारीख', signFactory: 'फ़ैक्टरी की ओर से, और तारीख',
    wrong: 'कुछ गलत है? अपने सुपरवाइज़र को बताएँ।', madeWith: 'FAMS से बनी',
    days: (n) => `${n} दिन`, hours: (n) => `${n} घंटे`,
    lines: { fullDays: 'मज़दूरी, पूरे दिन', partDays: 'मज़दूरी, अधूरे दिन', offDays: 'साप्ताहिक छुट्टी या त्योहार पर काम', holiday: 'सवेतन त्योहार', leave: 'सवेतन छुट्टी', overtime: 'ओवरटाइम', bonus: 'बोनस', tax: 'टैक्स', advance: 'एडवांस की कटौती', deduction: 'अन्य कटौती' },
    marks: { P: ['हा', 'हाज़िर'], h: ['½', 'आधा दिन काम, आधा दिन छुट्टी'], L: ['छु', 'सवेतन छुट्टी'], U: ['बि', 'बिना वेतन छुट्टी'], H: ['त्यो', 'सवेतन त्योहार'], N: ['त', 'त्योहार, बिना वेतन'], W: ['सा', 'साप्ताहिक छुट्टी'], A: ['गै', 'गैरहाज़िर'], M: ['?', 'जाने का समय नहीं मिला'] },
    weekdays: ['र', 'सो', 'मं', 'बु', 'गु', 'शु', 'श'],
    months: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  },
};

/** The page a worker opens from WhatsApp. */
export const SHARED_WORDS: Record<Lang, {
  title: string; ask: string; open: string; opening: string; save: string; gone: string; goneHelp: string;
  wrong: (left: number) => string; wait: string; reopened: string; failed: string;
}> = {
  en: {
    title: 'Your payslip', ask: 'Type the last 4 digits of your phone number', open: 'Open payslip', opening: 'Opening…', save: 'Save or print',
    gone: 'This link does not work any more', goneHelp: 'Ask your supervisor to send your payslip again.',
    wrong: (n) => `Those digits do not match. You have ${n} ${n === 1 ? 'try' : 'tries'} left.`, wait: 'Too many tries. Wait 15 minutes.',
    reopened: 'This payslip is being corrected. Try again later.', failed: 'Could not open it. Check the internet and try again.',
  },
  hi: {
    title: 'आपकी वेतन पर्ची', ask: 'अपने फ़ोन नंबर के आखिरी 4 अंक लिखें', open: 'वेतन पर्ची खोलें', opening: 'खुल रही है…', save: 'सेव या प्रिंट करें',
    gone: 'यह लिंक अब काम नहीं करता', goneHelp: 'अपने सुपरवाइज़र से वेतन पर्ची दोबारा भेजने को कहें।',
    wrong: (n) => `अंक मेल नहीं खाते। ${n} कोशिश बाकी है।`, wait: 'बहुत बार कोशिश हुई। 15 मिनट रुकें।',
    reopened: 'यह वेतन पर्ची सुधारी जा रही है। बाद में देखें।', failed: 'नहीं खुली। इंटरनेट देखें और फिर कोशिश करें।',
  },
};

/** The WhatsApp message. It never says how much: a message can be seen on a locked phone. */
export function shareMessage(name: string, month: string, factory: string, link: string, lang: Lang): string {
  return lang === 'hi'
    ? `नमस्ते ${name}, ${monthName(month, lang)} की आपकी वेतन पर्ची तैयार है:\n${link}\n\nखोलने के लिए इस फ़ोन नंबर के आखिरी 4 अंक लिखें। लिंक 14 दिन चलेगा।\n${factory}`
    : `Hello ${name}, your payslip for ${monthName(month, lang)} is ready:\n${link}\n\nTo open it, type the last 4 digits of this phone number. The link works for 14 days.\n${factory}`;
}

/** Whole rupees as ₹18,520; paise only when there are some. */
export function money(rupees: number): string {
  const paise = Math.round(rupees * 100);
  return `₹${(paise / 100).toLocaleString('en-IN', paise % 100 ? { minimumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
}

const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const HI = ('शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस '
  + 'बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस '
  + 'चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ '
  + 'साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी '
  + 'अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');

const under100 = (n: number, lang: Lang): string =>
  lang === 'hi' ? HI[n] : n < 20 ? EN_ONES[n] : EN_TENS[Math.floor(n / 10)] + (n % 10 ? `-${EN_ONES[n % 10]}` : '');

function whole(n: number, lang: Lang): string {
  if (n < 100) return under100(n, lang);
  const units: [number, string, string][] = [[10_000_000, 'crore', 'करोड़'], [100_000, 'lakh', 'लाख'], [1000, 'thousand', 'हज़ार'], [100, 'hundred', 'सौ']];
  const [size, en, hi] = units.find(([s]) => n >= s)!;
  const rest = n % size;
  const joined = lang === 'en' && rest > 0 && rest < 100 ? ' and ' : ' ';
  return `${whole(Math.floor(n / size), lang)} ${lang === 'hi' ? hi : en}${rest ? joined + whole(rest, lang) : ''}`;
}

/** The amount in words, the way it is said in India. */
export function inWords(rupees: number, lang: Lang): string {
  const paise = Math.round(rupees * 100);
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  if (lang === 'hi') return `${whole(r, lang)} ${r === 1 ? 'रुपया' : 'रुपये'}${p ? ` और ${whole(p, lang)} पैसे` : ''}`;
  const text = `${whole(r, lang)} ${r === 1 ? 'rupee' : 'rupees'}${p ? ` and ${whole(p, lang)} paise` : ''}`;
  return text[0].toUpperCase() + text.slice(1);
}

/** "2027-01" as "January 2027". */
export const monthName = (month: string, lang: Lang): string => `${WORDS[lang].months[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

export function period(month: string, lang: Lang): string {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return lang === 'hi' ? `1 से ${last} ${monthName(month, lang)}` : `1 to ${last} ${monthName(month, lang)}`;
}

/** "17:00" as "5:00 pm". */
export function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Sunday is 0, for each day of the month. */
export const weekdayOf = (month: string, day: number): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, day)).getUTCDay();

/** The last month that is over, in India: the one most likely to be paid now. */
export function lastMonth(now: Date): string {
  const [y, m] = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
