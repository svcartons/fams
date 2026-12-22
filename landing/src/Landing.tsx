// The FAMS landing page, built from the Astryx centered-hero template and Astryx components.
// Content matches the current /welcome/ page; only the build and the design system change.

import {useEffect, useState, type CSSProperties, type ReactNode} from 'react';
import {VStack, HStack, Layout, LayoutContent} from '@astryxdesign/core/Layout';
import {Text, Heading} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import {Section} from '@astryxdesign/core/Section';
import {Grid} from '@astryxdesign/core/Grid';
import {Card} from '@astryxdesign/core/Card';
import {Badge} from '@astryxdesign/core/Badge';
import {List, ListItem} from '@astryxdesign/core/List';
import {Avatar} from '@astryxdesign/core/Avatar';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {Stepper, Step} from '@astryxdesign/core/Stepper';
import {Divider} from '@astryxdesign/core/Divider';
import {Link} from '@astryxdesign/core/Link';
import {TopNav} from '@astryxdesign/core/TopNav';
import {rtlStyles} from '@astryxdesign/core/utils';
import {ArrowRightIcon, CheckCircleIcon, WifiIcon} from '@heroicons/react/20/solid';
import {pilotHref} from './contact';

/* ------------------------------------------------------------------ shared bits */

const wrap: CSSProperties = {width: '100%', maxWidth: 1200, marginInline: 'auto'};
const narrow: CSSProperties = {maxWidth: 640};
const figures: CSSProperties = {fontVariantNumeric: 'tabular-nums'};

function Head({id, title, lead, center}: {id: string; title: ReactNode; lead?: ReactNode; center?: boolean}) {
  return (
    <VStack gap={3} hAlign={center ? 'center' : 'start'} style={narrow}>
      <Heading level={2} type="display-3" id={id} textWrap="balance" justify={center ? 'center' : 'start'}>
        {title}
      </Heading>
      {lead && (
        <Text type="large" color="secondary" textWrap="pretty" justify={center ? 'center' : 'start'}>
          {lead}
        </Text>
      )}
    </VStack>
  );
}

function PilotButton({size = 'lg'}: {size?: 'md' | 'lg'}) {
  return (
    <Button
      label="Request a pilot"
      variant="primary"
      size={size}
      href={pilotHref}
      endContent={<Icon icon={ArrowRightIcon} size="sm" color="inherit" xstyle={rtlStyles.mirror} />}
    />
  );
}

/* India time and the shift running now: Morning 8 am to 5 pm, Night 8 pm to 5 am */
function useShiftClock() {
  const read = () => {
    const now = new Date();
    const [h, m] = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false})
      .format(now)
      .split(':')
      .map(Number);
    const mins = (h % 24) * 60 + m;
    const shift = mins >= 480 && mins < 1020 ? 'Morning shift' : mins >= 1200 || mins < 300 ? 'Night shift' : 'Between shifts';
    const time = new Intl.DateTimeFormat('en-IN', {timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true})
      .format(now)
      .replace(/\s?(am|pm)$/i, x => ' ' + x.trim().toLowerCase());
    return {time, shift, isOn: shift !== 'Between shifts'};
  };
  const [state, set] = useState(read);
  useEffect(() => {
    const id = window.setInterval(() => set(read()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return state;
}

/* ------------------------------------------------------------------ header */

function Header() {
  const clock = useShiftClock();
  return (
    <TopNav
      label="Main"
      heading={
        <Link href="#top" label="FAMS, back to the top">
          <img src="/images/fams-logo-sm.png" width={110} height={28} alt="FAMS" style={{display: 'block'}} />
        </Link>
      }
      centerContent={
        <HStack gap={6} className="nav-links">
          <Link href="#gate">Entrance check-in</Link>
          <Link href="#pay">Pay</Link>
          <Link href="#features">Features</Link>
          <Link href="#faq">Questions</Link>
        </HStack>
      }
      endContent={
        <HStack gap={4} vAlign="center">
          <HStack gap={2} vAlign="center" className="nav-clock" aria-label="Time in India now and the shift running">
            <StatusDot variant={clock.isOn ? 'success' : 'neutral'} label={clock.shift} />
            <Text type="supporting" color="secondary" style={figures}>
              {clock.time} · {clock.shift}
            </Text>
          </HStack>
          <Link href="/login" hasUnderline>
            Sign in
          </Link>
        </HStack>
      }
    />
  );
}

/* ------------------------------------------------------------------ hero: the owner's Today screen */

type Punch = {id: string; name: string; meta: string; time: string; status: ReactNode};
const today: Punch[] = [
  {id: 'W01', name: 'Ravi Kumar', meta: 'W01 · Packing line 2', time: '8:58 am', status: <Badge variant="warning" label="Late 58 min" />},
  {id: 'W07', name: 'Lakshmi S', meta: 'W07 · Printing', time: '7:51 am', status: <Badge variant="success" label="In" />},
  {id: 'W12', name: 'Murugan A', meta: 'W12 · Corrugation', time: '7:46 am', status: <Badge variant="success" label="In" />},
  {id: 'W15', name: 'Meena P', meta: 'W15 · Packing line 1', time: '7:58 am', status: <Badge variant="error" label="Check photo" />},
  {id: 'W21', name: 'Selvam V', meta: 'W21 · Dispatch', time: '7:40 am', status: <Badge variant="success" label="In" />},
];

function TodayScreen() {
  return (
    <Card padding={0} role="img" aria-label="The FAMS Today screen: workers checked in at the entrance this morning">
      <HStack gap={3} paddingInline={5} paddingBlock={3} vAlign="center" hAlign="between">
        <Text weight="medium">Today · Friday 11 December</Text>
        <Text type="supporting" color="secondary">Morning shift · 8:00 am</Text>
      </HStack>
      <Divider />
      <HStack gap={6} paddingInline={5} paddingBlock={3} style={figures} className="wrap-row">
        <Text type="supporting"><Text weight="semibold">42</Text> on site</Text>
        <Text type="supporting"><Text weight="semibold">3</Text> late</Text>
        <Text type="supporting"><Text weight="semibold">3</Text> not in yet</Text>
        <Text type="supporting"><Text weight="semibold">1</Text> to check</Text>
      </HStack>
      <Divider />
      <List hasDividers density="balanced">
        {today.map(p => (
          <ListItem
            key={p.id}
            startContent={<Avatar name={p.name} size="sm" tooltip={false} />}
            label={p.name}
            description={p.meta}
            endContent={
              <HStack gap={3} vAlign="center">
                <Text style={figures}>{p.time}</Text>
                {p.status}
              </HStack>
            }
          />
        ))}
      </List>
    </Card>
  );
}

function Hero() {
  return (
    <VStack gap={10} id="top">
      <VStack gap={6} hAlign="center">
        <Badge variant="neutral" label="One tablet at the factory entrance" />
        <VStack gap={3} hAlign="center">
          <Heading level={1} type="display-1" justify="center" textWrap="balance">
            Attendance and payroll for factories
          </Heading>
          <Text type="large" color="secondary" justify="center" textWrap="balance" style={{maxWidth: 620}}>
            Workers check in by face at a tablet at the entrance. FAMS counts hours, overtime and advances, and gives
            you the amount to pay at month end.
          </Text>
        </VStack>
        <HStack gap={3} hAlign="center" className="wrap-row">
          <PilotButton />
          <Button label="Sign in" variant="secondary" size="lg" href="/login" />
        </HStack>
        <Text type="supporting" color="secondary" justify="center">
          In daily use for about 45 workers at a packaging plant in Bengaluru, since May 2026.
        </Text>
      </VStack>
      <Section variant="muted" padding={6} style={{borderRadius: 'var(--radius-page)'}}>
        <VStack style={{maxWidth: 880, marginInline: 'auto'}}>
          <TodayScreen />
        </VStack>
      </Section>
    </VStack>
  );
}

/* ------------------------------------------------------------------ pay */

type PayRow = {id: string; name: string; meta: string; pay: string};
const payRows: PayRow[] = [
  {id: 'W01', name: 'Ravi Kumar', meta: '26 days · 12 h OT · advance', pay: '₹14,800'},
  {id: 'W07', name: 'Lakshmi S', meta: '25 days · 4 h OT', pay: '₹15,400'},
  {id: 'W12', name: 'Murugan A', meta: '26 days · 18 h OT', pay: '₹17,400'},
  {id: 'W15', name: 'Meena P', meta: '24 days · 15 h OT · advance', pay: '₹14,400'},
  {id: 'W21', name: 'Selvam V', meta: '26 days · 9 h OT', pay: '₹16,500'},
];

function Line({label, value, tone}: {label: string; value: string; tone?: 'minus'}) {
  return (
    <HStack hAlign="between" gap={4} paddingBlock={2}>
      <Text color="secondary">{label}</Text>
      <Text weight="medium" style={{...figures, whiteSpace: 'nowrap', color: tone === 'minus' ? 'var(--color-text-error, #b42318)' : undefined}}>
        {value}
      </Text>
    </HStack>
  );
}

function Pay() {
  return (
    <VStack gap={8} id="pay" aria-labelledby="pay-h">
      <Head
        id="pay-h"
        title="Each worker's pay, worked out for the month"
        lead="Days and overtime come from the entrance. Advances are taken back by instalment, from salary or overtime pay. Check the amount, then export the month for your accountant."
      />
      <Card padding={0} role="img" aria-label="The FAMS salary screen for December, with Ravi Kumar's month opened">
        <Grid columns={{minWidth: 340, max: 2}} gap={0}>
          <VStack>
            <HStack hAlign="between" paddingInline={5} paddingBlock={3}>
              <Text weight="medium">Salary · December 2026</Text>
              <Text type="supporting" color="secondary">45 workers</Text>
            </HStack>
            <Divider />
            <List hasDividers density="balanced">
              {payRows.map((r, i) => (
                <ListItem
                  key={r.id}
                  isSelected={i === 0}
                  startContent={<Avatar name={r.name} size="sm" tooltip={false} />}
                  label={r.name}
                  description={r.meta}
                  endContent={<Text weight="medium" style={figures}>{r.pay}</Text>}
                />
              ))}
            </List>
          </VStack>
          <Section variant="muted" padding={6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center">
                <VStack gap={0}>
                  <Text weight="semibold" size="lg">Ravi Kumar</Text>
                  <Text type="supporting" color="secondary">W01 · Packing line 2 · 1 to 31 December</Text>
                </VStack>
                <Badge variant="neutral" label="Not finalised" />
              </HStack>
              <VStack gap={0}>
                <Line label="26 days at ₹600" value="₹15,600" />
                <Line label="12 overtime hours at ₹100" value="₹1,200" />
                <Line label="Advance taken back, from salary" value="−₹2,000" tone="minus" />
              </VStack>
              <Divider />
              <VStack gap={2}>
                <Text type="label" color="secondary">Advance</Text>
                <ProgressBar label="Advance paid back" value={4000} max={6000} variant="success" isLabelHidden />
                <Text type="supporting" color="secondary" style={figures}>
                  Taken 4 November · ₹4,000 of ₹6,000 paid back · ₹2,000 left
                </Text>
              </VStack>
              <Card variant="blue" padding={4}>
                <HStack hAlign="between" vAlign="center">
                  <Text weight="medium">To pay</Text>
                  <Text type="display-3" style={figures}>₹14,800</Text>
                </HStack>
              </Card>
              <HStack>
                <Button label="Finalise December" variant="secondary" isDisabled />
              </HStack>
            </VStack>
          </Section>
        </Grid>
      </Card>
    </VStack>
  );
}

/* ------------------------------------------------------------------ the entrance tablet, in 3 steps */

const tabletFrame: CSSProperties = {
  width: 'min(72%, 300px)',
  aspectRatio: '3 / 4',
  marginInline: 'auto',
  padding: 'var(--spacing-3, 12px)',
  borderRadius: 28,
  background: 'var(--color-text-primary)',
  boxShadow: '0 30px 60px -30px rgb(15 23 42 / .5)',
};

function TabletScreen({step}: {step: number}) {
  const done = step === 2;
  const screen: CSSProperties = {
    height: '100%',
    borderRadius: 16,
    padding: 'var(--spacing-4, 16px)',
    background: done ? '#15803d' : '#111c38',
    color: '#fff',
    transition: 'background-color .35s ease',
  };
  return (
    <VStack style={tabletFrame} role="img" aria-label={['The tablet asking the worker to look at the screen', 'The tablet asking the worker to blink twice', 'The tablet showing Ravi checked in at 8:58 am'][step]}>
      <VStack style={screen} gap={3} hAlign="center" vAlign="center">
        <HStack hAlign="between" style={{width: '100%', opacity: 0.7}}>
          <Text type="code" color="inherit" size="2xs">Main entrance</Text>
          <Text type="code" color="inherit" size="2xs">8:58 am</Text>
        </HStack>
        <VStack gap={3} hAlign="center" vAlign="center" style={{flex: 1}}>
          {step === 0 && (
            <>
              <Text color="inherit" size="sm" style={{opacity: 0.6}}>Friday 11 December</Text>
              <Text type="code" color="inherit" style={{fontSize: 56, lineHeight: 1, ...figures}}>8:58</Text>
              <Text color="inherit" size="sm" justify="center">Look at the screen to check in</Text>
            </>
          )}
          {step === 1 && (
            <>
              <svg viewBox="0 0 100 110" width="120" fill="none" stroke="#f2b33d" strokeWidth="3" aria-hidden="true">
                <ellipse cx="50" cy="55" rx="34" ry="44" strokeDasharray="10 7" />
                <circle cx="37" cy="48" r="3.5" fill="#fff" stroke="none" />
                <circle cx="63" cy="48" r="3.5" fill="#fff" stroke="none" />
                <path d="M38 74q12 9 24 0" stroke="#fff" />
              </svg>
              <Text color="inherit" weight="medium" size="lg">Blink twice</Text>
              <Text color="inherit" size="sm" style={{opacity: 0.7}}>Then turn your head a little</Text>
            </>
          )}
          {done && (
            <>
              <Icon icon={CheckCircleIcon} color="inherit" style={{width: 72, height: 72}} />
              <Text color="inherit" weight="medium" size="lg">Checked in, Ravi</Text>
              <Text color="inherit" size="sm" style={{opacity: 0.85}}>8:58 am · Morning shift</Text>
            </>
          )}
        </VStack>
      </VStack>
    </VStack>
  );
}

const steps = [
  {label: 'The worker looks at the tablet', description: 'A double tap wakes the screen. No cards or fingerprints, and nothing to touch after that.'},
  {label: 'Two blinks and a head turn', description: 'This checks for a live face, which stops a printed photo or a phone held up to the camera. Anything unsure goes to your supervisor.'},
  {label: 'The punch is saved with its shift', description: 'It shows on your Today screen at once, in India time. Unsure ones keep their photo for review.'},
];

function Gate() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => setActive(a => (a + 1) % steps.length), 4000);
    return () => window.clearInterval(id);
  }, [paused]);
  return (
    <Grid columns={{minWidth: 340, max: 2}} gap={10} id="gate" aria-labelledby="gate-h">
      <VStack gap={6} vAlign="center">
        <Head id="gate-h" title="The entrance tablet, in 3 steps" />
        <Stepper
          activeStep={active}
          orientation="vertical"
          label="How a worker checks in"
          onStepClick={i => {
            setActive(i);
            setPaused(true);
          }}>
          {steps.map((s, i) => (
            <Step key={s.label} step={i} label={s.label} description={s.description} />
          ))}
        </Stepper>
      </VStack>
      <Section variant="muted" padding={10} style={{borderRadius: 'var(--radius-page)'}}>
        <TabletScreen step={active} />
      </Section>
    </Grid>
  );
}

/* ------------------------------------------------------------------ built for how a factory runs */

function Feature({title, text, children}: {title: string; text: string; children: ReactNode}) {
  return (
    <Card padding={6}>
      <VStack gap={5}>
        <VStack gap={2}>
          <Heading level={3}>{title}</Heading>
          <Text color="secondary" textWrap="pretty">{text}</Text>
        </VStack>
        <Card variant="muted" padding={4}>
          {children}
        </Card>
      </VStack>
    </Card>
  );
}

function Features() {
  return (
    <VStack gap={8} id="features" aria-labelledby="features-h">
      <Head
        id="features-h"
        title="Built for how a factory runs"
        lead="Night shifts, uncertain face matches, advances and patchy internet."
      />
      <Grid columns={{minWidth: 320, max: 2}} gap={4}>
        <Feature title="Counts night shifts on the right day" text="A shift that ends after midnight stays one working day, with overtime past its end.">
          <VStack gap={3}>
            <HStack hAlign="between">
              <Text weight="medium">Night shift</Text>
              <Text type="supporting" color="secondary">10 December</Text>
            </HStack>
            <ProgressBar
              label="Night shift hours"
              value={9}
              max={10}
              isLabelHidden
              marks={[{value: 4, label: '12 am, still 10 Dec'}, {value: 9, label: '5 am shift end'}]}
            />
            <HStack hAlign="between">
              <Text type="code" size="2xs" color="secondary">8 pm</Text>
              <Text type="code" size="2xs" color="secondary">6 am</Text>
            </HStack>
            <Line label="Shift 8 pm–5 am, 1 h break" value="8 h" />
            <HStack hAlign="between" vAlign="center">
              <Text color="secondary">Overtime, left 6 am</Text>
              <Badge variant="warning" label="1 h" />
            </HStack>
          </VStack>
        </Feature>
        <Feature title="Shows the photo when a face match is unsure" text="Your supervisor sees the photo taken at that moment, then accepts or rejects it.">
          <VStack gap={3}>
            <HStack hAlign="between">
              <Text weight="medium">Check photo</Text>
              <Text type="supporting" color="secondary">7:58 am</Text>
            </HStack>
            <HStack gap={3} vAlign="center">
              <Avatar name="Meena P" size={40} shape="rounded" tooltip={false} />
              <VStack gap={0} style={{flex: 1}}>
                <Text weight="medium">Meena P</Text>
                <Text type="supporting" color="secondary">W15 · Low light</Text>
              </VStack>
              <Badge variant="warning" label="71% match" />
            </HStack>
            <Line label="Flagged because" value="Face not clear" />
            <HStack gap={2} hAlign="end">
              <Button label="Reject" variant="secondary" size="sm" />
              <Button label="Accept" variant="primary" size="sm" />
            </HStack>
          </VStack>
        </Feature>
        <Feature title="Takes advances back by instalment" text="Per month or all at once, from salary or overtime pay. The rest carries over.">
          <VStack gap={4}>
            {[
              {who: 'Ravi', how: '₹2,000 a month, from salary', paid: 4000, of: 6000, left: '₹2,000 left'},
              {who: 'Meena', how: 'From OT pay', paid: 1500, of: 3000, left: '₹1,500 left'},
            ].map(a => (
              <VStack gap={2} key={a.who}>
                <HStack hAlign="between">
                  <VStack gap={0}>
                    <Text weight="medium">{a.who}</Text>
                    <Text type="supporting" color="secondary">{a.how}</Text>
                  </VStack>
                  <Text weight="medium" style={figures}>{a.left}</Text>
                </HStack>
                <ProgressBar label={`${a.who}'s advance paid back`} value={a.paid} max={a.of} variant="success" isLabelHidden />
              </VStack>
            ))}
          </VStack>
        </Feature>
        <Feature title="Keeps the entrance working offline" text="The tablet stores every punch and sends them when the connection is back.">
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center">
              <HStack gap={2} vAlign="center">
                <Icon icon={WifiIcon} size="sm" color="secondary" />
                <Text weight="medium">Entrance tablet</Text>
              </HStack>
              <Badge variant="error" label="Offline" />
            </HStack>
            <List hasDividers density="compact" edge="flush">
              <ListItem startContent={<Avatar name="Anand" size="sm" tooltip={false} />} label="Anand" description="7:55 am" endContent={<Badge label="Waiting to send" />} />
              <ListItem startContent={<Avatar name="Devi" size="sm" tooltip={false} />} label="Devi" description="7:57 am" endContent={<Badge label="Waiting to send" />} />
            </List>
            <Text type="supporting" color="secondary">2 punches saved on the tablet. They send when Wi-Fi is back.</Text>
          </VStack>
        </Feature>
      </Grid>
    </VStack>
  );
}

/* ------------------------------------------------------------------ what happens on the floor */

const floor = [
  {time: '7:55 am', what: 'Wi-Fi drops while Anand checks in', badge: <Badge variant="error" label="Waiting to send" />, does: 'The tablet keeps the punch and sends it when the connection is back.'},
  {time: '8:58 am', what: 'Ravi checks in on the 8:00 am morning shift', badge: <Badge variant="warning" label="Late 58 min" />, does: 'Marked late on the Today screen, with the time he arrived.'},
  {time: 'Month end', what: 'Ravi took ₹6,000 in November and pays it back ₹2,000 a month', badge: <Badge variant="neutral" label="−₹2,000" />, does: 'Taken off December pay, from salary. ₹2,000 left to pay back.'},
];

function Floor() {
  return (
    <VStack gap={8} id="examples" aria-labelledby="examples-h">
      <Head id="examples-h" title="What happens on the floor, and what FAMS does about it" />
      <VStack gap={0}>
        {floor.map(f => (
          <VStack gap={0} key={f.time}>
            <Divider />
            <Grid columns={{minWidth: 260, max: 3}} gap={4} style={{paddingBlock: 'var(--spacing-6, 24px)'}}>
              <VStack gap={1}>
                <Text type="code" color="accent" style={figures}>{f.time}</Text>
                <Heading level={3}>{f.what}</Heading>
              </VStack>
              <VStack gap={2} hAlign="start">
                {f.badge}
              </VStack>
              <Text color="secondary" textWrap="pretty">{f.does}</Text>
            </Grid>
          </VStack>
        ))}
        <Divider />
      </VStack>
    </VStack>
  );
}

/* ------------------------------------------------------------------ who, data, questions */

function Who() {
  const people = [
    ['Owners', 'See who is in right now, who is late, and what the month will cost, without waiting for the accounts team.'],
    ['Supervisors', 'Check punches where the face match was unsure and fix a missed check-out, with each worker’s day in front of you.'],
    ['Accountants', 'Open the month, see each worker’s days, overtime and advance, then export it as a CSV file.'],
    ['Workers', 'Look at the camera at the entrance. No card to forget, no friend to clock in for them.'],
  ];
  return (
    <VStack gap={8} aria-labelledby="who-h">
      <Head id="who-h" title="Made for factories that run on shifts" lead="Everyone who touches attendance and pay gets the screen they need, and nothing more." />
      <Grid columns={{minWidth: 220, max: 4}} gap={6}>
        {people.map(([t, p]) => (
          <VStack gap={2} key={t}>
            <Divider variant="strong" />
            <Heading level={3}>{t}</Heading>
            <Text color="secondary" textWrap="pretty">{p}</Text>
          </VStack>
        ))}
      </Grid>
    </VStack>
  );
}

function Data() {
  const points = [
    ['Kept apart, factory by factory', 'Each factory sees only its own workers, punches and pay. The database itself enforces it, not just the screens.'],
    ['Face photos are encrypted', 'Stored face photos are encrypted, and only your admins can see them. Workers are told their face is used for attendance before they are added.'],
    ['Every change leaves a record', 'Corrections, approvals and advances are logged with who made them and when.'],
    ['Old face data is cleared', 'Face data of workers who have left is removed after a number of days you set.'],
  ];
  return (
    <Section variant="muted" padding={10} style={{borderRadius: 'var(--radius-page)'}} aria-labelledby="data-h">
      <VStack gap={8}>
        <Head id="data-h" title="Your workers’ data stays yours" lead="Face photos and pay are sensitive. FAMS is built to keep them that way." />
        <Grid columns={{minWidth: 300, max: 2}} gap={6}>
          {points.map(([t, p]) => (
            <VStack gap={2} key={t}>
              <Heading level={3}>{t}</Heading>
              <Text color="secondary" textWrap="pretty">{p}</Text>
            </VStack>
          ))}
        </Grid>
      </VStack>
    </Section>
  );
}

function Faq() {
  const qa = [
    ['Which tablet does FAMS need at the entrance?', 'Any tablet or phone with a front camera and a web browser, on a stand at the entrance, with Wi-Fi or mobile data.'],
    ['Does FAMS work when the internet is down?', 'Yes. The tablet saves each punch and sends it when the connection is back.'],
    ['Can a worker check in with someone’s photo?', 'The tablet asks for blinks and a head turn, which stops a printed photo or a photo on a phone. No face check is perfect, so a punch that doesn’t look right keeps its photo and goes to your supervisor to accept or reject.'],
    ['How does FAMS pay overtime?', 'Hours past the end of a shift count as overtime, at each worker’s own hourly rate.'],
    ['Can my accountant get the monthly pay?', 'Yes. Export any month as a CSV file. Finalising the month locks its figures.'],
  ];
  return (
    <VStack gap={8} id="faq" aria-labelledby="faq-h">
      <Head id="faq-h" title="Questions owners ask" />
      <VStack gap={0}>
        {qa.map(([q, a]) => (
          <VStack gap={0} key={q}>
            <Divider />
            <Grid columns={{minWidth: 300, max: 2}} gap={4} style={{paddingBlock: 'var(--spacing-6, 24px)'}}>
              <Heading level={3}>{q}</Heading>
              <Text color="secondary" textWrap="pretty">{a}</Text>
            </Grid>
          </VStack>
        ))}
        <Divider />
      </VStack>
    </VStack>
  );
}

/* ------------------------------------------------------------------ close and footer */

function Close() {
  return (
    <Card variant="blue" padding={10} id="contact" aria-labelledby="close-h">
      <Grid columns={{minWidth: 320, max: 2}} gap={10}>
        <VStack gap={5} vAlign="center">
          <Heading level={2} type="display-2" id="close-h" textWrap="balance">
            Put FAMS at your factory entrance
          </Heading>
          <Text type="large" color="secondary" textWrap="pretty">
            Tell us about your factory. We help you add your workers and shifts, and you take the first check-in the
            same day.
          </Text>
          <HStack gap={3} className="wrap-row">
            <PilotButton />
            <Button label="Sign in" variant="secondary" size="lg" href="/login" />
          </HStack>
        </VStack>
        <TabletScreen step={2} />
      </Grid>
    </Card>
  );
}

function Footer() {
  return (
    <VStack gap={6} paddingBlock={8}>
      <Divider />
      <Grid columns={{minWidth: 200, max: 3}} gap={6}>
        <VStack gap={3}>
          <img src="/images/fams-logo-sm.png" width={142} height={36} alt="FAMS" />
          <Text color="secondary">Face check-in, attendance and payroll for factories.</Text>
        </VStack>
        <VStack gap={2}>
          <Text type="label" color="secondary">Product</Text>
          <Link href="#gate">Entrance check-in</Link>
          <Link href="#pay">Pay</Link>
          <Link href="#features">Features</Link>
        </VStack>
        <VStack gap={2}>
          <Text type="label" color="secondary">Help</Text>
          <Link href="#faq">Questions</Link>
          <Link href="/privacy">Privacy policy</Link>
          <Link href="/login">Sign in</Link>
        </VStack>
      </Grid>
      <Text type="supporting" color="secondary">© 2026 FAMS, by Sri Vigneshwara Packaging</Text>
    </VStack>
  );
}

/* ------------------------------------------------------------------ page */

export default function Landing() {
  return (
    <Layout
      height="auto"
      header={<Header />}
      content={
        <LayoutContent role="main" padding={6}>
          <VStack gap={10} style={{...wrap, rowGap: 'clamp(64px, 10vw, 128px)', paddingBlock: 'var(--spacing-8, 32px)'}}>
            <Hero />
            <Gate />
            <Pay />
            <Features />
            <Floor />
            <Who />
            <Data />
            <Faq />
            <Close />
          </VStack>
          <VStack style={wrap}>
            <Footer />
          </VStack>
        </LayoutContent>
      }
    />
  );
}
