/* The try-it demo. The camera picture is read on the visitor's own device and never sent or saved.
   The face model is the kiosk's own (/mediapipe and /models) and is fetched only when someone presses the camera button. */
const $ = selector => document.querySelector(selector);
const rupees = n => `₹${n.toLocaleString('en-IN')}`;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const indiaTime = () => new Intl.DateTimeFormat('en-IN', {timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true}).format(new Date()).toLowerCase();

/* ---- check in ---- */
const box = $('[data-try]'), video = $('[data-try-video]'), field = $('#try-name');
const parts = [...box.querySelectorAll('[data-part]')];
const say = (title, line = '') => { $('[data-try-title]').textContent = title; $('[data-try-line]').textContent = line; };
const show = name => parts.forEach(part => { part.toggleAttribute('hidden', part.dataset.part !== name); });
const dots = [...box.querySelectorAll('.try__dots i')];
const mark = done => dots.forEach((dot, i) => dot.classList.toggle('is-done', i < done));
const visitor = () => field.value.trim() || 'You';
let stream = null, run = 0, model = null, photo = null;

/* the two big files, fetched here so the visitor can see how far along they are */
const FILES = [['/mediapipe/vision_wasm_internal.wasm', 14665716], ['/models/face_landmarker.task', 3758596]];
let got = 0;
const progress = () => Math.min(99, Math.floor(100 * got / (FILES[0][1] + FILES[1][1])));
const download = async url => {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} ${answer.status}`);
  const reader = answer.body.getReader(), pieces = [];
  for (let step; !(step = await reader.read()).done;) { pieces.push(step.value); got += step.value.length; }
  return new Blob(pieces, {type: answer.headers.get('content-type')});
};
const loadModel = () => model ??= (async () => {
  got = 0;
  const [{FaceLandmarker}, wasm, task] = await Promise.all([import('/welcome/vision.mjs'), ...FILES.map(([url]) => download(url))]);
  const made = await FaceLandmarker.createFromOptions({wasmLoaderPath: '/mediapipe/vision_wasm_internal.js', wasmBinaryPath: URL.createObjectURL(wasm)}, {
    baseOptions: {modelAssetBuffer: new Uint8Array(await task.arrayBuffer()), delegate: 'CPU'},
    runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
  });
  const blank = document.createElement('canvas'); // the first run is slow, so do it before the visitor starts
  blank.width = blank.height = 320;
  made.detectForVideo(blank, performance.now());
  return made;
})().catch(error => { model = null; throw error; });

const stopCamera = () => { stream?.getTracks().forEach(track => track.stop()); stream = null; video.srcObject = null; };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/* how open the eyes are (1 open, 0 shut) and which way the nose points between the two cheeks */
const read = face => {
  const shapes = face.faceBlendshapes?.[0]?.categories, points = face.faceLandmarks?.[0];
  if (!shapes || !points) return null;
  const shut = name => shapes.find(shape => shape.categoryName === name)?.score ?? 0;
  const [nose, left, right] = [points[1], points[234], points[454]];
  return {eyes: 1 - (shut('eyeBlinkLeft') + shut('eyeBlinkRight')) / 2, turn: (nose.x - left.x) / (right.x - left.x)};
};
const snap = () => {
  const side = Math.min(video.videoWidth, video.videoHeight), canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const pen = canvas.getContext('2d');
  pen.translate(96, 0);
  pen.scale(-1, 1);
  pen.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, 96, 96);
  return canvas;
};

async function withCamera() {
  const mine = ++run;
  const current = () => mine === run;
  photo = null;
  mark(0);
  show('wait');
  say('Allow the camera', 'Your browser will ask you.');
  try {
    const opened = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'user', width: {ideal: 640}, height: {ideal: 480}}, audio: false});
    if (!current()) return opened.getTracks().forEach(track => track.stop());
    stream = opened;
    video.srcObject = stream;
    await video.play();
    const told = setInterval(() => { if (current()) say('Loading the face check', `${progress()}% done. Only needed the first time.`); }, 200);
    const eyes = await loadModel().finally(() => clearInterval(told));
    if (!current()) return;
    show('camera');
    say('Look at the camera', 'Keep your face inside the oval.');

    const first = [];
    let base = null, shut = false, blinks = 0, last = -1;
    const end = performance.now() + 40000;
    while (current() && performance.now() < end) {
      await new Promise(requestAnimationFrame);
      if (video.currentTime === last) continue;
      last = video.currentTime;
      const face = read(eyes.detectForVideo(video, performance.now()));
      box.classList.toggle('is-seen', !!face);
      if (!face) continue;
      if (!base) {
        if (face.eyes > .4 && first.push(face) >= 8) {
          base = {eyes: first.reduce((sum, f) => sum + f.eyes, 0) / 8, turn: first.reduce((sum, f) => sum + f.turn, 0) / 8};
          photo = snap();
          say('Blink twice', 'Slowly, like you mean it.');
        }
      } else if (blinks < 2) { // the kiosk's own limits: below 60% is shut, back above 80% is open
        if (!shut && face.eyes < .6 * base.eyes) shut = true;
        else if (shut && face.eyes > .8 * base.eyes) {
          shut = false;
          mark(++blinks);
          if (blinks === 2) say('Turn your head a little', 'Left or right, then you’re in.');
        }
      } else if (Math.abs(face.turn - base.turn) > .12) {
        mark(3);
        stopCamera();
        return finish();
      }
    }
    if (current()) { stopCamera(); fail('That one didn’t work', 'Try again in better light, or tap your way through.'); }
  } catch (error) {
    if (!current()) return;
    stopCamera();
    const blocked = error?.name === 'NotAllowedError';
    fail(blocked ? 'Camera not allowed' : 'No camera to use', blocked ? 'Allow it in your browser, or tap your way through.' : 'You can still tap your way through.');
  }
}
const fail = (title, line) => { box.classList.remove('is-seen'); show('fail'); say(title, line); };

/* the same steps by hand: two blinks and a head turn */
let taps = 0;
const tapButton = $('[data-try-tap]'), face = $('[data-try-face]');
const byHand = () => {
  run++;
  stopCamera();
  photo = null;
  taps = 0;
  mark(0);
  tapButton.textContent = 'Blink';
  show('hand');
  say('Blink twice', 'Press the button to blink.');
  tapButton.focus({preventScroll: true});
};
tapButton.addEventListener('click', async () => {
  const mine = run;
  mark(++taps);
  const move = taps < 3 ? 'is-blinking' : 'is-turning';
  face.classList.remove('is-blinking', 'is-turning');
  void face.getBoundingClientRect();
  face.classList.add(move);
  if (taps === 2) { tapButton.textContent = 'Turn head'; say('Now turn your head', 'One more press.'); }
  if (taps === 3) { tapButton.disabled = true; await wait(still ? 0 : 700); tapButton.disabled = false; if (mine === run) finish(); }
});

const finish = () => {
  box.classList.remove('is-seen');
  const name = visitor(), time = indiaTime();
  show('done');
  say(name === 'You' ? 'You’re checked in' : `Checked in, ${name}`, `${time}, India time`);
  const rows = $('[data-try-rows]');
  rows.querySelector('.is-you')?.remove();
  const row = $('[data-try-row]').content.firstElementChild.cloneNode(true);
  const avatar = row.querySelector('.row__av');
  if (photo) avatar.replaceChildren(photo);
  else avatar.textContent = name.split(/\s+/).map(word => [...word][0]).join('').slice(0, 2).toUpperCase();
  row.querySelector('b').textContent = name;
  row.querySelector('.row__time').textContent = time;
  rows.prepend(row);
  $('[data-try-site]').textContent = '42';
  $('[data-calc-name]').textContent = name === 'You' ? 'You take home' : `${name} takes home`;
  $('[data-try-again]').focus({preventScroll: true});
};
const start = () => {
  run++;
  stopCamera();
  box.classList.remove('is-seen');
  mark(0);
  show('start');
  say('Your turn', 'Type a name, then check in.');
};
$('[data-try-camera]').addEventListener('click', withCamera);
$('[data-try-retry]').addEventListener('click', withCamera);
box.querySelectorAll('[data-try-hand]').forEach(button => button.addEventListener('click', byHand));
box.querySelectorAll('[data-try-cancel]').forEach(button => button.addEventListener('click', start));
$('[data-try-again]').addEventListener('click', start);
/* the camera never stays on behind the visitor's back */
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) start(); });
addEventListener('pagehide', stopCamera);
new IntersectionObserver(([entry]) => { if (!entry.isIntersecting && stream) start(); }).observe(box);

/* ---- work out a month ---- */
const calc = $('[data-calc]'), sum = $('[data-calc-total]');
const value = name => Number(calc.elements[name].value);
let shown = 0, timer = 0;
const work = () => {
  const [wage, days, hours, rate] = ['wage', 'days', 'hours', 'rate'].map(value);
  const base = wage * days, over = hours * rate, back = Math.min(value('advance'), base + over);
  return {wage, days, hours, rate, base, over, back, total: base + over - back};
};
const update = () => {
  const month = work();
  for (const input of calc.querySelectorAll('input')) {
    const share = (input.value - input.min) / (input.max - input.min);
    input.style.setProperty('--at', `${share * 100}%`);
    const text = input.dataset.money === undefined ? `${input.value} ${input.dataset.unit}` : rupees(Number(input.value));
    calc.querySelector(`output[for="${input.id}"]`).textContent = text;
    input.setAttribute('aria-valuetext', text);
  }
  $('[data-calc-base]').textContent = rupees(month.base);
  $('[data-calc-over]').textContent = rupees(month.over);
  $('[data-calc-back]').textContent = month.back ? `−${rupees(month.back)}` : rupees(0);
  cancelAnimationFrame(timer);
  const from = shown, began = performance.now();
  const frame = now => {
    const p = still ? 1 : Math.min(1, (now - began) / 350);
    shown = Math.round(from + (month.total - from) * (1 - (1 - p) ** 3));
    sum.textContent = rupees(shown);
    if (p < 1) timer = requestAnimationFrame(frame);
  };
  frame(began);
};
calc.addEventListener('input', update);
calc.addEventListener('submit', event => {
  event.preventDefault();
  const m = work();
  let name = visitor() === 'You' ? 'Sample worker' : visitor();
  if (/^[=+\-@\t]/.test(name)) name = `'${name}`; // a spreadsheet must not read a name as a formula
  const lines = [['Worker', 'Days', 'Daily wage', 'Overtime hours', 'Overtime rate', 'Advance taken back', 'To pay'], [`"${name.replace(/"/g, '""')}"`, m.days, m.wage, m.hours, m.rate, m.back, m.total]];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff' + lines.map(line => line.join(',')).join('\r\n')], {type: 'text/csv'}));
  link.download = 'fams-sample-month.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
start();
update();
