/** What the worker reads before agreeing to an advance, in each language. No screen code, so it is unit-tested. */
export type AgreeAdvance = { employeeCode: string; date: string; amount: number; monthlyDeduction: number | null; takeFrom: 'salary' | 'ot'; owed: number };

const en = {
  label: 'English', locale: 'en-IN',
  title: 'Is this right?', advance: 'Advance', salary: 'Cut from salary', ot: 'Cut from overtime pay',
  monthly: '{amount} every month', once: 'All at once', all: 'Total cut, all advances', total: 'Total left to repay',
  yes: 'Yes, I agree', no: 'No, this is wrong', saving: 'Saving…', failed: 'Not saved. Please try again.',
  look: 'Look at the camera, then tap again.', thanks: 'Thank you.', told: 'Your answer is saved. Please talk to the owner.',
  photo: 'Your photo is kept with this answer until the money is paid back.', listen: 'Listen',
};
export type AgreeText = typeof en;

export const AGREE_TEXT = {
  en,
  kn: {
    label: 'ಕನ್ನಡ', locale: 'kn-IN',
    title: 'ಇದು ಸರಿಯೇ?', advance: 'ಮುಂಗಡ ಹಣ', salary: 'ಸಂಬಳದಿಂದ ಕಡಿತ', ot: 'ಓವರ್‌ಟೈಮ್ ಹಣದಿಂದ ಕಡಿತ',
    monthly: 'ಪ್ರತಿ ತಿಂಗಳು {amount}', once: 'ಒಂದೇ ಸಲ ಪೂರ್ತಿ', all: 'ಎಲ್ಲಾ ಮುಂಗಡಗಳ ಒಟ್ಟು ಕಡಿತ', total: 'ಒಟ್ಟು ತೀರಿಸಬೇಕಾದ ಹಣ',
    yes: 'ಹೌದು, ಒಪ್ಪುತ್ತೇನೆ', no: 'ಇಲ್ಲ, ಇದು ತಪ್ಪು', saving: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…', failed: 'ಉಳಿಸಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    look: 'ಕ್ಯಾಮೆರಾ ನೋಡಿ, ನಂತರ ಮತ್ತೆ ಒತ್ತಿ.', thanks: 'ಧನ್ಯವಾದ.', told: 'ನಿಮ್ಮ ಉತ್ತರ ಉಳಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಮಾಲೀಕರ ಜೊತೆ ಮಾತನಾಡಿ.',
    photo: 'ಹಣ ತೀರುವವರೆಗೆ ನಿಮ್ಮ ಫೋಟೋವನ್ನು ಈ ಉತ್ತರದ ಜೊತೆ ಇಡಲಾಗುತ್ತದೆ.', listen: 'ಕೇಳಿಸಿ',
  },
  hi: {
    label: 'हिन्दी', locale: 'hi-IN',
    title: 'क्या यह सही है?', advance: 'एडवांस', salary: 'वेतन से कटेगा', ot: 'ओवरटाइम के पैसे से कटेगा',
    monthly: 'हर महीने {amount}', once: 'एक बार में पूरा', all: 'सभी एडवांस मिलाकर कटेगा', total: 'कुल चुकाना बाकी',
    yes: 'हाँ, मंज़ूर है', no: 'नहीं, यह गलत है', saving: 'सेव हो रहा है…', failed: 'सेव नहीं हुआ। फिर से कोशिश करें।',
    look: 'कैमरे की ओर देखें, फिर दोबारा दबाएँ।', thanks: 'धन्यवाद।', told: 'आपका जवाब सेव हो गया। कृपया मालिक से बात करें।',
    photo: 'पैसा चुकने तक आपकी फोटो इस जवाब के साथ रखी जाएगी।', listen: 'सुनें',
  },
  ta: {
    label: 'தமிழ்', locale: 'ta-IN',
    title: 'இது சரியா?', advance: 'முன்பணம்', salary: 'சம்பளத்திலிருந்து பிடித்தம்', ot: 'ஓவர்டைம் பணத்திலிருந்து பிடித்தம்',
    monthly: 'மாதம் {amount}', once: 'ஒரே தடவையில் முழுவதும்', all: 'எல்லா முன்பணத்துக்கும் மொத்தப் பிடித்தம்', total: 'மொத்தம் திருப்பித் தர வேண்டியது',
    yes: 'ஆம், சம்மதம்', no: 'இல்லை, இது தவறு', saving: 'சேமிக்கிறது…', failed: 'சேமிக்க முடியவில்லை. மீண்டும் முயலுங்கள்.',
    look: 'கேமராவைப் பார்த்து, மீண்டும் அழுத்துங்கள்.', thanks: 'நன்றி.', told: 'உங்கள் பதில் சேமிக்கப்பட்டது. உரிமையாளரிடம் பேசுங்கள்.',
    photo: 'பணம் திருப்பித் தரும் வரை உங்கள் புகைப்படம் இந்தப் பதிலுடன் வைக்கப்படும்.', listen: 'கேளுங்கள்',
  },
} satisfies Record<string, AgreeText>;

export type AgreeLang = keyof typeof AGREE_TEXT;

export const money = (n: number, sym: string) => `${sym}${n.toLocaleString('en-IN')}`;

/** Everything one worker still owes, over all their advances. The server checks it against its own sum. */
export const totalOwed = (advances: Pick<AgreeAdvance, 'employeeCode' | 'owed'>[], employeeCode: string) =>
  advances.filter((a) => a.employeeCode === employeeCode).reduce((s, a) => s + Math.round(a.owed * 100), 0) / 100;

/** What all the worker's open advances take back together, or null when there is only one. As the server works it out. */
export function totalCut(advances: Pick<AgreeAdvance, 'employeeCode' | 'owed' | 'monthlyDeduction'>[], employeeCode: string): { monthly: number; once: number } | null {
  const open = advances.filter((a) => a.employeeCode === employeeCode && a.owed > 0);
  if (open.length < 2) return null;
  const sum = (rows: typeof open) => rows.reduce((s, a) => s + Math.round(Math.min(a.monthlyDeduction ?? a.owed, a.owed) * 100), 0) / 100;
  return { monthly: sum(open.filter((a) => a.monthlyDeduction)), once: sum(open.filter((a) => !a.monthlyDeduction)) };
}

export const cutText = (cut: { monthly: number; once: number }, t: AgreeText, sym: string) =>
  [cut.monthly && t.monthly.replace('{amount}', money(cut.monthly, sym)), cut.once && `${money(cut.once, sym)} ${t.once.toLowerCase()}`].filter(Boolean).join(' + ');

export function agreeRows(a: AgreeAdvance, owed: number, cut: { monthly: number; once: number } | null, t: AgreeText, sym: string): { label: string; value: string }[] {
  const day = new Date(`${a.date}T12:00:00`).toLocaleDateString(t.locale, { day: 'numeric', month: 'long' });
  return [
    { label: `${t.advance}, ${day}`, value: money(a.amount, sym) },
    { label: a.takeFrom === 'ot' ? t.ot : t.salary, value: a.monthlyDeduction ? t.monthly.replace('{amount}', money(a.monthlyDeduction, sym)) : t.once },
    ...(cut ? [{ label: t.all, value: cutText(cut, t, sym) }] : []),
    { label: t.total, value: money(owed, sym) },
  ];
}
