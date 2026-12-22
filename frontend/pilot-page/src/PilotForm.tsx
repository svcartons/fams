import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {FormLayout} from '@astryxdesign/core/FormLayout';
import {Grid} from '@astryxdesign/core/Grid';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Link} from '@astryxdesign/core/Link';
import {RadioList, RadioListItem} from '@astryxdesign/core/RadioList';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {BookOpen, CalendarDays, Check, Coins, Ellipsis, Fingerprint, Layers, Package, Phone, Table2, Ticket, TriangleAlert, X, type LucideIcon} from 'lucide-react';
import type {ReactNode} from 'react';
import {EXTRAS, MESSAGES, STEPS, WORKER_BANDS, type Extra, type Field} from './request';

// These run at build time only. The page ships their HTML, and client.ts moves between the states.
const still = () => {};

const ICONS: Record<string, LucideIcon> = {
  'Paper register': BookOpen, 'Punch card': Ticket, Fingerprint, Excel: Table2, Other: Ellipsis,
  'Daily wage': Coins, 'Monthly salary': CalendarDays, 'Piece rate': Package, 'A mix': Layers,
};

/** A shift choice shows its day: one, two or three parts of 24 hours filled in. */
const DayParts = ({count}: {count: number}) => (
  <span className="parts" aria-hidden="true">{[1, 2, 3].map(n => <i key={n} className={n <= count ? 'is-on' : undefined} />)}</span>
);
const picture = (name: string, option: string) => {
  if (name === 'shifts') return <DayParts count={parseInt(option, 10)} />;
  const Icon = ICONS[option];
  if (Icon) return <Icon className="pick__icon" aria-hidden="true" strokeWidth={1.6} />;
  return undefined;
};

function Pick({name}: {name: Extra}) {
  const {label, options} = EXTRAS.find(q => q.name === name)!;
  return (
    <RadioList label={`${label} (optional)`} orientation="horizontal" htmlName={name} controlClassName={`picks picks--${name}`} value="" onChange={still}>
      {options.map(option => <RadioListItem key={option} label={option} value={option} startContent={picture(name, option)} />)}
    </RadioList>
  );
}

const Step = ({index, children}: {index: number; children: ReactNode}) => (
  <section className="step" data-step={index} hidden={index > 0} aria-labelledby={`ask-${index}`}>
    <h2 id={`ask-${index}`} tabIndex={-1}>{STEPS[index].ask}</h2>
    <FormLayout>{children}</FormLayout>
  </section>
);

export function PilotForm({isWrong = false, isSending = false, isLast = false}: {isWrong?: boolean; isSending?: boolean; isLast?: boolean}) {
  const text = (field: Field) => ({
    htmlName: field,
    size: 'lg' as const,
    value: '',
    onChange: still,
    statusVariant: 'detached' as const,
    status: isWrong ? {type: 'error' as const, message: MESSAGES[field]} : undefined,
  });
  return (
    <form method="post" noValidate>
      <ol className="progress" aria-label="Steps">{STEPS.map(({ask}, i) => <li key={ask} data-mark={i} aria-current={i === 0 ? 'step' : undefined}><span className="hide">{ask}</span></li>)}</ol>
      <Step index={0}>
        <TextInput label="Factory name" autoComplete="organization" {...text('factory')} />
        <TextInput label="City or town" autoComplete="address-level2" {...text('city')} />
      </Step>
      <Step index={1}>
        <RadioList
          label="Workers"
          orientation="horizontal"
          htmlName="workers"
          controlClassName="picks picks--workers"
          value=""
          onChange={still}
          status={isWrong ? {type: 'error', message: MESSAGES.workers} : undefined}>
          {WORKER_BANDS.map(band => <RadioListItem key={band} label={band} value={band} />)}
        </RadioList>
        <Pick name="shifts" />
      </Step>
      <Step index={2}>
        <Pick name="attendance" />
        <Pick name="pay" />
      </Step>
      <Step index={3}>
        <Grid columns={{minWidth: 200}} gap={5}>
          <TextInput label="Your name" autoComplete="name" {...text('name')} />
          <TextInput label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" {...text('mobile')} />
        </Grid>
        <Pick name="callTime" />
        <Pick name="start" />
        <TextArea label="Anything we should know? (optional)" rows={2} {...text('note')} />
      </Step>
      <label className="robot" aria-hidden="true">Leave this empty<input type="checkbox" name="website" tabIndex={-1} autoComplete="off" /></label>
      <div data-problem role="alert" hidden />
      <HStack gap={3} className="moves">
        <Button type="button" label="Back" variant="ghost" size="lg" data-back="" />
        <Button type="submit" label={isSending ? 'Sending' : isLast ? 'Request a pilot' : 'Next'} variant="primary" size="lg" isLoading={isSending} data-go="" />
      </HStack>
      <p className="small" data-wait role="status" hidden>Used only to talk to you about FAMS. <a href="/privacy">Privacy policy</a></p>
    </form>
  );
}

export const Problem = () => (
  <Banner status="error" icon={<TriangleAlert className="problem__icon" aria-hidden="true" strokeWidth={2} />} title="Not sent yet" description={<><span data-why /> <Link href="mailto:">Send by email</Link></>}
    endContent={<button type="button" className="problem__close" aria-label="Close this message" data-close><X aria-hidden="true" strokeWidth={2} /></button>} />
);

export const Sent = () => (
  <div className="sent">
    <div className="progress progress--done" aria-hidden="true">{STEPS.map(({ask}) => <span key={ask} />)}</div>
    <h2 tabIndex={-1}>We have your request.</h2>
    <div className="callcard">
      <span className="callcard__phone" aria-hidden="true"><Phone strokeWidth={1.8} /></span>
      <div>
        <p className="callcard__who">We will call <span data-fill="name" /></p>
        <p className="callcard__number" data-fill="mobile" />
        <p className="callcard__when" data-fill="when" />
      </div>
    </div>
    <ol className="trail">
      <li className="is-done"><i aria-hidden="true"><Check strokeWidth={3} /></i><b>Request received</b><span data-fill="time" /></li>
      <li><i aria-hidden="true" /><b>We call you</b><span>About your shifts, weekly off and pay.</span></li>
      <li><i aria-hidden="true" /><b>We set it up with you</b><span>On your own tablet or phone.</span></li>
      <li><i aria-hidden="true" /><b>Your workers check in</b><span>Compare it with your register, then decide.</span></li>
    </ol>
    <HStack gap={3} wrap="wrap" className="sent__acts">
      <Button label="Back to the FAMS page" variant="primary" size="lg" href="/welcome/" />
      <Button label="Correct my details" variant="ghost" size="lg" data-again="" />
    </HStack>
  </div>
);
