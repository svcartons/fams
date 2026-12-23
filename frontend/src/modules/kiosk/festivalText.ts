/** The kiosk's festival question in each language. Dates come from the browser's own calendar names. */
const en = {
  label: 'English', locale: 'en-IN',
  ask: 'Are you going home for the festival?', yes: 'Yes, I am going', no: 'No, I am staying', later: 'Ask me later',
  last: 'Your last day at work?', back: 'Your first day back at work?', unsure: 'I don’t know yet',
  check: 'Is this right?', lastDay: 'Last day at work', backDay: 'Back at work', correct: 'Yes, correct', change: 'Change',
  bye: 'Thank you. Safe journey.', thanks: 'Thank you.', saving: 'Saving…', failed: 'Not saved. Please try again.',
  note: 'This answer does not change your pay.', listen: 'Listen',
};
export type FestivalText = typeof en;

export const FESTIVAL_TEXT = {
  en,
  kn: {
    label: 'ಕನ್ನಡ', locale: 'kn-IN',
    ask: 'ಹಬ್ಬಕ್ಕೆ ಊರಿಗೆ ಹೋಗುತ್ತೀರಾ?', yes: 'ಹೌದು, ಹೋಗುತ್ತೇನೆ', no: 'ಇಲ್ಲ, ಇಲ್ಲೇ ಇರುತ್ತೇನೆ', later: 'ಆಮೇಲೆ ಕೇಳಿ',
    last: 'ಕೆಲಸಕ್ಕೆ ಬರುವ ಕೊನೆಯ ದಿನ?', back: 'ಮತ್ತೆ ಕೆಲಸಕ್ಕೆ ಬರುವ ದಿನ?', unsure: 'ಇನ್ನೂ ಗೊತ್ತಿಲ್ಲ',
    check: 'ಇದು ಸರಿಯೇ?', lastDay: 'ಕೊನೆಯ ದಿನ', backDay: 'ಮತ್ತೆ ಕೆಲಸಕ್ಕೆ', correct: 'ಹೌದು, ಸರಿ', change: 'ಬದಲಿಸಿ',
    bye: 'ಧನ್ಯವಾದ. ಸುಖವಾಗಿ ಹೋಗಿ ಬನ್ನಿ.', thanks: 'ಧನ್ಯವಾದ.', saving: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…', failed: 'ಉಳಿಸಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    note: 'ಈ ಉತ್ತರದಿಂದ ನಿಮ್ಮ ಸಂಬಳ ಬದಲಾಗುವುದಿಲ್ಲ.', listen: 'ಕೇಳಿಸಿ',
  },
  hi: {
    label: 'हिन्दी', locale: 'hi-IN',
    ask: 'क्या त्योहार पर घर जाना है?', yes: 'हाँ, जाना है', no: 'नहीं, यहीं रहना है', later: 'बाद में पूछें',
    last: 'जाने से पहले काम का आख़िरी दिन?', back: 'काम पर वापस कब आएँगे?', unsure: 'अभी पता नहीं',
    check: 'क्या यह सही है?', lastDay: 'काम का आख़िरी दिन', backDay: 'काम पर वापसी', correct: 'हाँ, सही है', change: 'बदलें',
    bye: 'धन्यवाद। आपकी यात्रा शुभ हो।', thanks: 'धन्यवाद।', saving: 'सेव हो रहा है…', failed: 'सेव नहीं हुआ। फिर से कोशिश करें।',
    note: 'इस जवाब से आपका वेतन नहीं बदलेगा।', listen: 'सुनें',
  },
  ta: {
    label: 'தமிழ்', locale: 'ta-IN',
    ask: 'பண்டிகைக்கு ஊருக்குப் போகிறீர்களா?', yes: 'ஆமாம், போகிறேன்', no: 'இல்லை, இங்கேயே இருப்பேன்', later: 'பிறகு கேளுங்கள்',
    last: 'வேலைக்கு வரும் கடைசி நாள்?', back: 'மீண்டும் வேலைக்கு வரும் நாள்?', unsure: 'இன்னும் தெரியாது',
    check: 'இது சரியா?', lastDay: 'கடைசி வேலை நாள்', backDay: 'மீண்டும் வேலைக்கு', correct: 'ஆம், சரி', change: 'மாற்று',
    bye: 'நன்றி. நல்லபடியாகப் போய் வாருங்கள்.', thanks: 'நன்றி.', saving: 'சேமிக்கிறது…', failed: 'சேமிக்க முடியவில்லை. மீண்டும் முயலுங்கள்.',
    note: 'இந்தப் பதிலால் உங்கள் சம்பளம் மாறாது.', listen: 'கேளுங்கள்',
  },
} satisfies Record<string, FestivalText>;

export type FestivalLang = keyof typeof FESTIVAL_TEXT;

/** Short month names are ambiguous in some languages (Kannada "ಜನ" also means people), so they are spelled out. */
export function festivalDate(date: string, locale: string) {
  const d = new Date(`${date}T12:00:00`);
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(locale, o);
  const month = locale === 'en-IN' ? 'short' : 'long';
  return { weekday: part({ weekday: 'short' }), day: d.getDate(), month: part({ month }), full: part({ weekday: 'short', day: 'numeric', month }) };
}
