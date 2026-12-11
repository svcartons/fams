import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { getAuthConfig } from '../../../api/client';
import { useAuth } from '../../hooks/useAuth';
import type { KioskScene } from './kioskScene';
import './landing.css';

const CHAPTERS = [
  {
    title: 'Look at the screen. That’s the punch.',
    text: 'No cards to lose and nothing to touch. Workers blink and turn their head, so a photo held up to the camera isn’t enough.',
  },
  {
    title: 'Checked in, with the time and the shift.',
    text: 'Late, early or on a night shift that runs past midnight, each day is counted where it belongs. Doubtful punches keep their photo for your supervisor.',
  },
  {
    title: 'Hours turn into pay on their own.',
    text: 'Daily wage, overtime and advances taken back by instalment. At month end the amount to pay is already there, ready to export for your accountant.',
  },
  {
    title: 'The internet drops. The gate keeps working.',
    text: 'The tablet keeps every punch and sends them when the connection is back.',
  },
];

const STEPS = [
  ['Register your factory', 'Answer a few questions about your shifts and pay.'],
  ['Add your workers', 'Set each person’s shift and daily wage, and register their face.'],
  ['Put a tablet at the gate', 'Open the kiosk, sign in once, and the first scan is done.'],
];

export function Landing() {
  const { isAuthenticated, authReady } = useAuth();
  const [signupOpen, setSignupOpen] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [noGl, setNoGl] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const story = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void getAuthConfig().then((c) => setSignupOpen(!!c.signupOpen)).catch(() => {});
  }, []);

  useEffect(() => {
    const box = scroller.current;
    const el = story.current;
    const cv = canvas.current;
    if (!box || !el || !cv) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let scene: KioskScene | null = null;
    let gone = false;

    const progress = () => {
      const run = el.offsetHeight - box.clientHeight;
      const p = Math.min(1, Math.max(0, (box.scrollTop - el.offsetTop) / run)) * CHAPTERS.length;
      setChapter(Math.round(p));
      scene?.setProgress(p);
    };
    const fit = () => scene?.resize(cv.clientWidth, cv.clientHeight);
    const point = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') scene?.setPointer(e.clientX / window.innerWidth - 0.5, e.clientY / window.innerHeight - 0.5);
    };
    const sizes = new ResizeObserver(fit);
    const seen = new IntersectionObserver(([entry]) => (entry.isIntersecting ? scene?.play() : scene?.pause()));

    void import('./kioskScene')
      .then(async ({ KioskScene }) => {
        await Promise.all([document.fonts.load('40px Tanker'), document.fonts.load('600 40px Geist')]).catch(() => {});
        if (gone) return;
        try {
          scene = new KioskScene(cv, still);
        } catch {
          setNoGl(true);
          return;
        }
        fit();
        progress();
        sizes.observe(cv);
        seen.observe(cv);
        cv.classList.add('is-ready');
      })
      .catch(() => setNoGl(true));

    box.addEventListener('scroll', progress, { passive: true });
    window.addEventListener('pointermove', point);
    return () => {
      gone = true;
      box.removeEventListener('scroll', progress);
      window.removeEventListener('pointermove', point);
      sizes.disconnect();
      seen.disconnect();
      scene?.dispose();
    };
  }, []);

  if (authReady && isAuthenticated) return <Navigate to="/today" replace />;

  const actions = (
    <div className="lp-actions">
      {signupOpen ? (
        <>
          <Link to="/register" className="lp-btn lp-btn-main">Register your factory</Link>
          <Link to="/login" className="lp-btn lp-btn-ghost">Sign in</Link>
        </>
      ) : (
        <Link to="/login" className="lp-btn lp-btn-main">Sign in</Link>
      )}
    </div>
  );

  return (
    <div className="lp" ref={scroller}>
      <a className="lp-skip" href="#how">Skip to how it works</a>
      <header className="lp-bar">
        <span className="lp-name" translate="no">FAMS</span>
        <nav aria-label="Main">
          <a href="#how">How it works</a>
          <Link to="/login">Sign in</Link>
        </nav>
      </header>

      <main>
        <section className="lp-story" ref={story} aria-label="What FAMS does">
          <div className="lp-stage" aria-hidden="true">
            <canvas ref={canvas} className="lp-canvas" />
            {noGl && <div className="lp-nogl" />}
          </div>

          <div className={`lp-chapter lp-intro ${chapter === 0 ? 'is-on' : ''}`}>
            <h1>
              Every worker counted at the gate.
              <span>Every rupee worked out.</span>
            </h1>
            <p>
              FAMS puts a face-checking tablet at your factory gate. It records who came and when, adds up hours and
              overtime, and tells you what to pay.
            </p>
            {actions}
          </div>

          {CHAPTERS.map((c, i) => (
            <div key={c.title} className={`lp-chapter ${chapter === i + 1 ? 'is-on' : ''}`}>
              <h2>{c.title}</h2>
              <p>{c.text}</p>
            </div>
          ))}
        </section>

        <section id="how" className="lp-start">
          <div className="lp-wrap">
            <h2>Running in an afternoon</h2>
            <ol>
              {STEPS.map(([title, text]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-close">
          <div className="lp-wrap">
            <h2>All you need is a tablet at the gate.</h2>
            {actions}
          </div>
        </section>
      </main>

      <footer className="lp-wrap lp-foot">
        <span>
          © 2026 <span translate="no">Sri Vigneshwara Packaging</span>
        </span>
        <Link to="/privacy">Privacy policy</Link>
      </footer>
    </div>
  );
}
