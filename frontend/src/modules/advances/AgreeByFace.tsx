/**
 * The worker agrees to an advance on the owner's phone: their face is found and live-checked, they
 * read the amounts in their language, and tap Yes or No. The advance itself is already saved, so
 * closing this at any point changes nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle, X } from 'lucide-react';
import { answerAdvance, getFaceDescriptors, getSettings, type Advance, type AdvanceCut } from '../../api/client';
import {
  buildMatcher, captureSnapshot, ChallengeOverlay, detectLandmarks, loadModels, makeChallenge, parseRuntimeSettings,
  runChallenge, useVoice, verifyFace, type ChallengeView,
} from '../kiosk';
import { AGREE_TEXT, agreeRows, type AgreeLang } from './agree';
import './agree.css';

const LANG_KEY = 'fams_agree_lang';
const FIND_MS = 45_000;
/** The amounts are private, so an untouched screen closes them. */
const UNTOUCHED_MS = 60_000;
const YES_LOOKS = 5;

type Phase = 'loading' | 'find' | 'challenge' | 'agree' | 'thanks' | 'told' | 'problem';
type Engine = { tiny: boolean; live: boolean; matcher: ReturnType<typeof buildMatcher>['matcher'] };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const savedLang = (): AgreeLang => {
  const saved = localStorage.getItem(LANG_KEY);
  return saved && saved in AGREE_TEXT ? (saved as AgreeLang) : 'en';
};

export function AgreeByFace({ advance, owed, cut, sym, onClose }: { advance: Advance; owed: number; cut: AdvanceCut | null; sym: string; onClose(answered: boolean): void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const runRef = useRef(0);
  const [phase, setPhase] = useState<Phase>('loading');
  const [hint, setHint] = useState('');
  const [view, setView] = useState<ChallengeView | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<'look' | 'failed' | null>(null);
  const [lang, setLang] = useState(savedLang);
  const [touches, setTouches] = useState(0);
  const t = AGREE_TEXT[lang];
  const speak = useVoice(t.locale);
  const rows = agreeRows(advance, owed, cut, t, sym);
  const { employeeCode, name } = advance;

  const problem = useCallback((message: string) => {
    setView(null);
    setHint(message);
    setPhase('problem');
  }, []);

  /** Find the worker's face, then check it is a live person. */
  const check = useCallback(async () => {
    const run = ++runRef.current;
    const stale = () => run !== runRef.current;
    const engine = engineRef.current!;
    const video = videoRef.current!;
    try {
      setNotice(null);
      setHint('');
      setPhase('find');
      void video.play().catch(() => undefined); // some phones pause a video while it is hidden
      const started = Date.now();
      for (;;) {
        const seen = await verifyFace(video, engine.tiny, engine.matcher);
        if (stale()) return;
        if (seen.label === employeeCode) break;
        if (Date.now() - started > FIND_MS) return problem(`We could not find ${name}'s face. Try in better light.`);
        setHint(seen.faces > 1 ? 'Only one person in front of the camera' : seen.faces === 0 ? '' : seen.label === 'unknown' ? 'Face not recognised yet. Come closer.' : `This is not ${name}`);
        await wait(300);
        if (stale()) return;
      }
      setHint('');
      if (engine.live) {
        const challenge = makeChallenge();
        const id = Date.now();
        setView({ id, challenge, state: null, retry: false });
        setPhase('challenge');
        const result = await runChallenge(challenge, employeeCode, {
          now: () => performance.now(),
          wait,
          detectFrame: () => detectLandmarks(video),
          verify: (quick) => verifyFace(video, quick || engine.tiny, engine.matcher),
          cancelled: stale,
          onState: (state) => setView({ id, challenge, state, retry: false }),
        });
        if (stale() || result.kind === 'cancelled') return;
        if (result.kind === 'failed') return problem('The face check did not pass. Follow the steps on the screen and try again.');
      }
      setView(null);
      setTouches(0);
      setPhase('agree');
    } catch (err) {
      console.error(err);
      if (!stale()) problem('The face check stopped. Please try again.');
    }
  }, [employeeCode, name, problem]);

  useEffect(() => {
    dialogRef.current?.showModal();
    let stream: MediaStream | null = null;
    let closed = false;
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return problem('This device cannot open a camera here.');
      const opening = navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } });
      try {
        stream = await opening;
      } catch {
        if (!closed) problem('Allow the camera for this page, then try again.');
        return;
      }
      if (closed) return stream.getTracks().forEach((track) => track.stop());
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      try {
        const [settings, faces] = await Promise.all([getSettings(), getFaceDescriptors()]);
        if (closed) return;
        if (!faces.some((f) => f.employeeCode === employeeCode)) return problem(`${name} has no face registered. Register it on the Workers page first.`);
        const { threshold, useTinyDetector: tiny, livenessEnabled: live } = parseRuntimeSettings(settings);
        await loadModels(tiny, live);
        if (closed) return;
        engineRef.current = { tiny, live, matcher: buildMatcher(faces, threshold).matcher };
        void check();
      } catch (err) {
        console.error(err);
        if (!closed) problem('Could not start the face check. Check the internet, close this and try again.');
      }
    };
    void start();
    return () => {
      closed = true;
      runRef.current += 1;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [check, employeeCode, name, problem]);

  useEffect(() => {
    if (phase !== 'agree' || saving) return;
    titleRef.current?.focus();
    const id = setTimeout(() => problem('No answer was given.'), UNTOUCHED_MS);
    return () => clearTimeout(id);
  }, [phase, saving, touches, problem]);

  const answer = async (agreed: boolean) => {
    const engine = engineRef.current!;
    const video = videoRef.current!;
    setSaving(true);
    setNotice(null);
    try {
      // The person tapping Yes must still be the worker, not whoever is holding the phone
      let seen = await verifyFace(video, engine.tiny, engine.matcher);
      for (let i = 1; agreed && seen.label !== employeeCode && i < YES_LOOKS; i++) {
        await wait(200);
        seen = await verifyFace(video, engine.tiny, engine.matcher);
      }
      const isWorker = seen.label === employeeCode;
      if (agreed && !isWorker) {
        setNotice('look');
        return;
      }
      await answerAdvance(advance.id, {
        agreed, totalOwed: owed, cut, language: lang, liveCheck: engine.live, snapshot: captureSnapshot(video),
        confidence: isWorker && seen.distance !== undefined ? Math.round((1 - seen.distance) * 100) : null,
      });
      setPhase(agreed ? 'thanks' : 'told');
    } catch (err) {
      console.error(err);
      setNotice('failed');
    } finally {
      setSaving(false);
    }
  };

  const finished = phase === 'thanks' || phase === 'told';
  const close = () => onClose(finished);
  const pickLang = (next: AgreeLang) => {
    setLang(next);
    localStorage.setItem(LANG_KEY, next);
  };

  return (
    <dialog
      ref={dialogRef}
      className="fams-agree"
      aria-label={`Ask ${name} to agree`}
      onCancel={(e) => { e.preventDefault(); if (!saving) close(); }}
      onPointerDown={() => setTouches((n) => n + 1)}
    >
      <div className={`fams-agree-camera${phase === 'agree' ? ' is-small' : ''}`} hidden={finished || phase === 'problem'}>
        <video ref={videoRef} autoPlay muted playsInline />
        {phase === 'challenge' && view && <ChallengeOverlay view={view} />}
        {(phase === 'loading' || phase === 'find') && (
          <p className="fams-agree-find" role="status">
            <b>{phase === 'loading' ? 'Starting the camera…' : `Turn the screen to ${name}`}</b>
            {hint && <span>{hint}</span>}
          </p>
        )}
      </div>

      {phase === 'problem' && (
        <div className="fams-agree-body is-message">
          <h2 role="alert">{hint}</h2>
          <p>The advance is saved. You can ask {name} later.</p>
          {engineRef.current && <button type="button" className="fams-agree-main" onClick={() => void check()}>Try again</button>}
        </div>
      )}

      {phase === 'agree' && (
        <div className="fams-agree-body" lang={lang}>
          <div className="fams-agree-langs" role="group" aria-label="Language">
            {(Object.keys(AGREE_TEXT) as AgreeLang[]).map((l) => (
              <button key={l} type="button" lang={l} aria-pressed={l === lang} disabled={saving} onClick={() => pickLang(l)}>{AGREE_TEXT[l].label}</button>
            ))}
          </div>
          <p className="fams-agree-name" lang="en">{name}</p>
          <h2 ref={titleRef} tabIndex={-1}>{t.title}</h2>
          <dl>
            {rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
          </dl>
          {speak && (
            <button type="button" className="fams-agree-listen" onClick={() => speak(`${rows.map((r) => `${r.label}: ${r.value}`).join('. ')}. ${t.title}`)}>{t.listen}</button>
          )}
          {notice && <p className="fams-agree-notice" role="alert">{t[notice]}</p>}
          <div className="fams-agree-choices">
            <button type="button" className="fams-agree-main" disabled={saving} onClick={() => void answer(true)}>{saving ? t.saving : t.yes}</button>
            <button type="button" disabled={saving} onClick={() => void answer(false)}>{t.no}</button>
          </div>
          <p className="fams-agree-note">{t.photo}</p>
        </div>
      )}

      {finished && (
        <div className="fams-agree-body is-message" role="status">
          {phase === 'thanks' && <CheckCircle aria-hidden="true" />}
          <h2 lang={lang}>{phase === 'thanks' ? t.thanks : t.told}</h2>
          <p>{phase === 'thanks' ? `${name} agreed.` : `${name} says this is wrong. The advance has not changed.`}</p>
          <button type="button" className="fams-agree-main" onClick={close}>Done</button>
        </div>
      )}

      {!finished && (
        <button type="button" className="fams-agree-close" aria-label="Close" disabled={saving} onClick={close}><X aria-hidden="true" /></button>
      )}
    </dialog>
  );
}
