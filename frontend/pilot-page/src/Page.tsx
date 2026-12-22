import {Theme} from '@astryxdesign/core/theme';
import {famsWebTheme} from './theme/fams-web.js';
import {PilotForm, Problem, Sent} from './PilotForm';
import {Preview} from './Preview';
import type {ReactNode} from 'react';
import {EMAIL} from './request';

const NEXT = [
  ['We call you', 'About your shifts, weekly off and pay.'],
  ['We set it up with you', 'On your own tablet or phone.'],
  ['Your workers check in', 'Compare it with your register, then decide.'],
];

/** Astryx names parts by their place in the tree, so every state is rendered in the same place. */
export const Styled = ({children}: {children: ReactNode}) => <Theme theme={famsWebTheme} mode="light">{children}</Theme>;
export const VIEWS = {
  right: <PilotForm />, last: <PilotForm isLast />, wrong: <PilotForm isWrong />, sending: <PilotForm isSending />, problem: <Problem />, sent: <Sent />,
};

export function Page() {
  return (
    <Theme theme={famsWebTheme} mode="light">
      <a className="skip" href="#form">Skip to the form</a>
      <header className="nav">
        <div className="wrap">
          <a href="/welcome/" aria-label="FAMS, home"><img src="/welcome/images/logo-2.webp" alt="FAMS" width="256" height="65" /></a>
          <a href="/login">Sign in</a>
        </div>
      </header>
      <main className="pilot">
        <div className="wash" aria-hidden="true" />
        <div className="wrap">
          <h1>Build your FAMS pilot</h1>
          <div className="pilot__grid">
            <section className="pilot__form" id="form" aria-label="Request a pilot" data-form>
              <PilotForm />
              <noscript><p>This form needs JavaScript. Write to <a href={`mailto:${EMAIL}?subject=FAMS%20pilot`}>{EMAIL}</a> instead.</p></noscript>
            </section>
            <Preview />
          </div>
          <section className="pilot__next" aria-labelledby="next-h">
            <h2 id="next-h">What happens next</h2>
            <ol>{NEXT.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}</ol>
            <p className="proof">In daily use at a packaging plant in Bengaluru since May 2026.</p>
          </section>
        </div>
      </main>
      <footer className="foot">
        <div className="wrap">
          <p>© 2026 FAMS, by Sri Vigneshwara Packaging</p>
          <ul>
            <li><a href="/welcome/">About FAMS</a></li>
            <li><a href={`mailto:${EMAIL}?subject=FAMS%20pilot`}>Write to us</a></li>
            <li><a href="/privacy">Privacy policy</a></li>
          </ul>
        </div>
      </footer>
    </Theme>
  );
}
