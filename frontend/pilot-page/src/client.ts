import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import './theme/fams-web.css';
import './page.css';
import {asEmail, EXTRAS, FIELDS, send, STEPS, showMobile, wake, wrongFields, type Answers, type Field} from './request';

const view = (name: string) => (document.getElementById(`view-${name}`) as HTMLTemplateElement).content;
const box = document.querySelector<HTMLElement>('[data-form]')!;
const form = box.querySelector('form')!;
const button = form.querySelector<HTMLButtonElement>('[data-go]')!;
const back = form.querySelector<HTMLButtonElement>('[data-back]')!;
const plan = document.querySelector<HTMLElement>('[data-plan]')!;
const problem = form.querySelector<HTMLElement>('[data-problem]')!;
const wait = form.querySelector<HTMLElement>('[data-wait]')!;
const waitText = wait.innerHTML;
const fieldOf = (root: ParentNode, name: Field) => root.querySelector(`[name="${name}"]`)!.closest('.astryx-field')!;

/** Makes `now` look like `next` and keeps the same boxes, so nothing typed and no focus is lost. */
function become(now: Element, next: Element) {
  for (const {name} of [...now.attributes]) if (!next.hasAttribute(name)) now.removeAttribute(name);
  for (const {name, value} of next.attributes) if (now.getAttribute(name) !== value) now.setAttribute(name, value);
  const from = [...now.childNodes];
  [...next.childNodes].forEach((child, i) => {
    const old = from[i];
    if (!old) now.append(child.cloneNode(true));
    else if (old instanceof Element && child instanceof Element && old.tagName === child.tagName) become(old, child);
    else if (!old.isEqualNode(child)) old.replaceWith(child.cloneNode(true));
  });
  from.slice(next.childNodes.length).forEach(node => node.remove());
}

let key = '';
const newKey = () => (key = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
let step = 0;
const tried = new Set<number>();
let sending = false;

const answers = () => {
  const data = new FormData(form);
  return Object.fromEntries([...FIELDS, ...EXTRAS.map(q => q.name)].map(field => [field, String(data.get(field) ?? '')])) as Answers;
};
const mark = (wrong: Field[]) => {
  for (const field of FIELDS) become(fieldOf(form, field), fieldOf(view(wrong.includes(field) ? 'wrong' : 'right'), field));
};
const part = (name: string) => plan.querySelector<HTMLElement>(`[data-p=${name}]`)!;
const put = (name: string, text: string) => {
  const spot = part(name);
  if (spot.textContent === text) return;
  spot.textContent = text;
  spot.classList.remove('is-new');
  void spot.offsetWidth; // starts the pop again
  spot.classList.add('is-new');
};
/** Every answer shows at once on their own sheet. */
function draw() {
  const a = answers();
  const shifts = parseInt(a.shifts, 10) || 1;
  put('factory', a.factory.trim() || 'Your factory');
  put('city', a.city.trim() || 'Your city');
  put('workers', a.workers.replace('Up to ', '').replace('More than ', '').replace(' to ', '–') + (a.workers.startsWith('More') ? '+' : '') || '0');
  put('shifts', a.shifts.startsWith('3') ? '3+' : String(shifts));
  put('shiftWord', shifts === 1 ? 'shift a day' : 'shifts a day');
  plan.querySelector<HTMLElement>('.day')!.dataset.shifts = String(shifts);
  if (a.attendance && a.attendance !== 'Other') part('attendance').textContent = a.attendance;
  plan.classList.toggle('has-attendance', !!a.attendance && a.attendance !== 'Other');
  const who = a.name.trim();
  part('call').textContent = who ? `We call ${who}` : 'We call you';
  part('callWhen').textContent = a.callTime;
  plan.classList.toggle('has-call', !!who);
}

function show(to: number, focus = true) {
  step = to;
  for (const section of form.querySelectorAll<HTMLElement>('[data-step]')) section.hidden = Number(section.dataset.step) !== to;
  for (const dot of form.querySelectorAll<HTMLElement>('[data-mark]')) {
    const i = Number(dot.dataset.mark);
    dot.classList.toggle('is-done', i < to);
    if (i === to) dot.setAttribute('aria-current', 'step');
    else dot.removeAttribute('aria-current');
  }
  back.hidden = to === 0;
  wait.hidden = to < STEPS.length - 1;
  setSending(false);
  if (!focus) return;
  form.querySelector<HTMLElement>(`#ask-${to}`)!.focus({preventScroll: true});
  if (box.getBoundingClientRect().top < 0) box.scrollIntoView({block: 'start'});
}
const goTo = (field: Field) => {
  const at = STEPS.findIndex(s => s.checks.includes(field));
  if (at !== step) show(at, false);
  form.querySelector<HTMLElement>(`[name="${field}"]`)!.focus();
};
const setSending = (on: boolean) => {
  sending = on;
  become(button, view(on ? 'sending' : step === STEPS.length - 1 ? 'last' : 'right').querySelector('[data-go]')!);
};
const tell = (why: string) => {
  problem.hidden = !why;
  problem.replaceChildren();
  if (!why) return;
  problem.append(view('problem').cloneNode(true));
  problem.querySelector('[data-why]')!.textContent = why;
  problem.querySelector('a')!.href = asEmail(answers());
  problem.querySelector('[data-close]')!.addEventListener('click', () => {
    tell('');
    button.focus();
  });
  problem.scrollIntoView({block: 'nearest'});
};

function showSent(sent: Answers) {
  form.hidden = true;
  box.append(view('sent').cloneNode(true));
  const fill = {
    name: sent.name.trim(),
    mobile: showMobile(sent.mobile),
    when: sent.callTime ? `In the ${sent.callTime.toLowerCase()}, about ${sent.factory.trim()}` : `About ${sent.factory.trim()}`,
    time: new Date().toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit'}),
  };
  for (const [name, value] of Object.entries(fill)) box.querySelector(`[data-fill=${name}]`)!.textContent = value;
  const page = box.querySelector('.sent')!;
  document.body.classList.add('is-finished');
  plan.classList.add('is-sent');
  page.querySelector('[data-again]')!.addEventListener('click', () => {
    page.remove();
    form.hidden = false;
    newKey();
    document.body.classList.remove('is-finished');
    plan.classList.remove('is-sent');
    goTo('name');
  });
  scrollTo({top: 0});
  page.querySelector('h2')!.focus({preventScroll: true});
}

form.addEventListener('focusin', wake, {once: true});
const wrongHere = () => wrongFields(answers()).filter(field => STEPS.some((s, i) => tried.has(i) && s.checks.includes(field)));
form.addEventListener('input', () => {
  draw();
  mark(wrongHere());
});
// The whole tile picks its answer, not only the small button hidden inside it
form.addEventListener('click', event => {
  const target = event.target as Element;
  const choice = target.closest('.astryx-radio-list-item')?.querySelector<HTMLInputElement>('input');
  if (!choice || target === choice) return;
  choice.focus({preventScroll: true});
  choice.click();
});
back.addEventListener('click', () => {
  if (!sending) show(step - 1);
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (sending) return;
  tried.add(step);
  tell('');
  const wrong = wrongHere();
  mark(wrong);
  if (wrong.length) return goTo(wrong[0]);
  if (step < STEPS.length - 1) return show(step + 1);
  const now = answers();

  setSending(true);
  const slow = setTimeout(() => (wait.textContent = 'Still sending. Keep this page open, it can take a minute.'), 5000);
  const result = await send(now, key, form.querySelector<HTMLInputElement>('[name=website]')!.checked);
  clearTimeout(slow);
  wait.innerHTML = waitText;
  setSending(false);
  if (result.ok) return showSent(now);
  tell(result.why);
  if (result.wrong?.length) {
    mark(result.wrong);
    goTo(result.wrong[0]);
  }
});
newKey();
draw(); // the browser may have kept answers from before a reload
show(0, false);
