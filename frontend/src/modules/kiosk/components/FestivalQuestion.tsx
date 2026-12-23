import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle } from 'lucide-react';
import { answerFestivalQuestion, type FestivalAnswer } from '../api';
import { FESTIVAL_TEXT, festivalDate, type FestivalLang } from '../festivalText';
import type { FestivalAsk } from '../useFestivalQuestion';
import './festivalQuestion.css';

/** An untouched question gives the camera back to the next person. */
const UNTOUCHED_MS = 20_000;
const LANG_KEY = 'fams_kiosk_festival_lang';

type Step = 'ask' | 'last' | 'back' | 'check';

function savedLang(): FestivalLang {
  const saved = localStorage.getItem(LANG_KEY);
  return saved && saved in FESTIVAL_TEXT ? (saved as FestivalLang) : 'en';
}

/** The device's voice for a language, if it has one. Browsers load the list late. */
function useVoice(locale: string) {
  const find = useCallback(
    () => window.speechSynthesis?.getVoices().find((v) => v.lang.replace('_', '-').startsWith(locale.slice(0, 2))) ?? null,
    [locale]
  );
  const [voice, setVoice] = useState(find);
  useEffect(() => {
    const update = () => setVoice(find());
    update();
    window.speechSynthesis?.addEventListener?.('voiceschanged', update);
    return () => {
      window.speechSynthesis?.removeEventListener?.('voiceschanged', update);
      window.speechSynthesis?.cancel();
    };
  }, [find]);
  return voice;
}

export function FestivalQuestion({ workerName, question, onDone }: { workerName: string; question: FestivalAsk; onDone(message?: string): void }) {
  const [lang, setLang] = useState(savedLang);
  const [step, setStep] = useState<Step>('ask');
  const [lastDay, setLastDay] = useState<string | null>(null);
  const [backDay, setBackDay] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const t = FESTIVAL_TEXT[lang];
  const voice = useVoice(t.locale);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  // Every tap starts the wait again; it never runs out while an answer is being saved
  const [touches, setTouches] = useState(0);
  useEffect(() => {
    if (saving) return;
    const id = setTimeout(() => doneRef.current(), UNTOUCHED_MS);
    return () => clearTimeout(id);
  }, [touches, saving]);

  useEffect(() => titleRef.current?.focus(), [step]);

  const save = async (answer: FestivalAnswer, message: string) => {
    setSaving(true);
    setFailed(false);
    try {
      await answerFestivalQuestion({ planId: question.plan.id, employeeCode: question.employeeCode, ...answer });
      doneRef.current(message);
    } catch (err) {
      console.warn('[Kiosk] Festival answer not saved', err);
      setSaving(false);
      setFailed(true);
    }
  };

  const title = t[step];
  const pickLang = (next: FestivalLang) => {
    setLang(next);
    localStorage.setItem(LANG_KEY, next);
  };
  const listen = () => {
    if (!voice) return;
    const words = new SpeechSynthesisUtterance(title);
    words.voice = voice;
    words.lang = voice.lang;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(words);
  };
  const dayButtons = (days: string[], pick: (day: string) => void) => (
    <div className="fams-fq-days">
      {days.map((day) => {
        const d = festivalDate(day, t.locale);
        return (
          <button key={day} type="button" aria-label={d.full} onClick={() => pick(day)}>
            <span>{d.weekday}</span>
            <b>{d.day}</b>
            <span>{d.month}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <section className="fams-fq" lang={lang} onPointerDown={() => setTouches((n) => n + 1)} onKeyDown={() => setTouches((n) => n + 1)}>
      <div className="fams-fq-top">
        <p className="fams-fq-who">
          <CheckCircle aria-hidden="true" />
          {workerName}
        </p>
        <div className="fams-fq-langs" role="group" aria-label="Language">
          {(Object.keys(FESTIVAL_TEXT) as FestivalLang[]).map((l) => (
            <button key={l} type="button" lang={l} aria-pressed={l === lang} onClick={() => pickLang(l)}>
              {FESTIVAL_TEXT[l].label}
            </button>
          ))}
        </div>
        {voice && (
          <button type="button" className="fams-fq-listen" onClick={listen}>
            {t.listen}
          </button>
        )}
      </div>

      <div className="fams-fq-body">
        <p className="fams-fq-name" lang="en">{question.plan.name}</p>
        <h1 ref={titleRef} tabIndex={-1}>{title}</h1>

        {step === 'ask' && (
          <>
            <div className="fams-fq-choices">
              <button type="button" className="is-main" disabled={saving} onClick={() => setStep('last')}>{t.yes}</button>
              <button type="button" disabled={saving} onClick={() => void save({ going: false, lastDay: null, backDay: null }, t.thanks)}>
                {saving ? t.saving : t.no}
              </button>
            </div>
            <button type="button" className="fams-fq-link" disabled={saving} onClick={() => onDone()}>{t.later}</button>
          </>
        )}
        {step === 'last' && dayButtons(question.lastDays, (day) => { setLastDay(day); setStep('back'); })}
        {step === 'back' && (
          <>
            {dayButtons(question.backDays, (day) => { setBackDay(day); setStep('check'); })}
            <button type="button" className="fams-fq-link" onClick={() => { setBackDay(null); setStep('check'); }}>{t.unsure}</button>
          </>
        )}
        {step === 'check' && lastDay && (
          <>
            <dl className="fams-fq-sum">
              <div><dt>{t.lastDay}</dt><dd>{festivalDate(lastDay, t.locale).full}</dd></div>
              <div><dt>{t.backDay}</dt><dd>{backDay ? festivalDate(backDay, t.locale).full : t.unsure}</dd></div>
            </dl>
            <div className="fams-fq-choices">
              <button type="button" className="is-main" disabled={saving} onClick={() => void save({ going: true, lastDay, backDay }, t.bye)}>
                {saving ? t.saving : t.correct}
              </button>
              <button type="button" disabled={saving} onClick={() => setStep('last')}>{t.change}</button>
            </div>
          </>
        )}
        {failed && <p className="fams-fq-failed" role="alert">{t.failed}</p>}
      </div>
      <p className="fams-fq-note">{t.note}</p>
    </section>
  );
}
