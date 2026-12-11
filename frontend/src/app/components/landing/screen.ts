/** Draws the kiosk's screen, one state at a time, onto a 768 x 1024 canvas. */
export type ScreenState = 'idle' | 'scan' | 'in' | 'pay' | 'offline';

export const SCREEN_W = 768;
export const SCREEN_H = 1024;

const FONT = 'Geist, system-ui, sans-serif';
const DISPLAY = 'Tanker, Geist, sans-serif';
const BLUE = '#3d6bff';
const AMBER = '#f2b33d';
const GREEN = '#1f9d62';

const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, weight: number, colour: string, align: CanvasTextAlign = 'center') {
  // weight 0 means the display face
  c.font = weight === 0 ? `${size}px ${DISPLAY}` : `${weight} ${size}px ${FONT}`;
  c.fillStyle = colour;
  c.textAlign = align;
  c.fillText(s, x, y);
}

function face(c: CanvasRenderingContext2D, cx: number, cy: number, blink: number, colour: string) {
  c.strokeStyle = colour;
  c.lineWidth = 7;
  c.lineCap = 'round';
  c.beginPath();
  c.ellipse(cx, cy, 120, 150, 0, 0, Math.PI * 2);
  c.stroke();
  c.fillStyle = colour;
  for (const dx of [-45, 45]) {
    c.beginPath();
    c.ellipse(cx + dx, cy - 25, 13, Math.max(2, 13 * (1 - blink)), 0, 0, Math.PI * 2);
    c.fill();
  }
  c.beginPath();
  c.moveTo(cx - 40, cy + 70);
  c.quadraticCurveTo(cx, cy + 95, cx + 40, cy + 70);
  c.stroke();
}

function bar(c: CanvasRenderingContext2D, ink: string) {
  text(c, 'FAMS', 56, 88, 38, 0, ink, 'left');
  text(c, '8:58', SCREEN_W - 56, 86, 30, 600, ink, 'right');
}

/** t: seconds since the page started; local: seconds since this state began. */
export function drawScreen(c: CanvasRenderingContext2D, state: ScreenState, t: number, local: number, still: boolean) {
  const cx = SCREEN_W / 2;
  c.clearRect(0, 0, SCREEN_W, SCREEN_H);

  if (state === 'in') {
    c.fillStyle = GREEN;
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    bar(c, '#e6fff2');
    const p = still ? 1 : ease(local / 0.7);
    c.strokeStyle = '#fff';
    c.lineWidth = 16;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(cx, 400, 150, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
    c.stroke();
    const q = still ? 1 : ease((local - 0.45) / 0.4);
    if (q > 0) {
      c.beginPath();
      c.moveTo(cx - 70, 405);
      c.lineTo(cx - 70 + 50 * Math.min(1, q * 2), 405 + 50 * Math.min(1, q * 2));
      if (q > 0.5) c.lineTo(cx - 20 + 110 * (q - 0.5) * 2, 455 - 110 * (q - 0.5) * 2);
      c.stroke();
    }
    text(c, 'Checked in', cx, 690, 92, 0, '#fff');
    text(c, 'Ravi, 8:58 am', cx, 760, 40, 500, '#e6fff2');
    text(c, 'Morning shift', cx, 820, 34, 400, '#bdf0d6');
    return;
  }

  const bg = c.createLinearGradient(0, 0, 0, SCREEN_H);
  bg.addColorStop(0, state === 'offline' ? '#2a1f0b' : '#0d1a3d');
  bg.addColorStop(1, state === 'offline' ? '#140f06' : '#060c1f');
  c.fillStyle = bg;
  c.fillRect(0, 0, SCREEN_W, SCREEN_H);
  bar(c, '#9fb0d8');

  if (state === 'idle') {
    text(c, '8:58', cx, 480, 210, 0, '#e8edff');
    const pulse = still ? 0.6 : 0.45 + 0.35 * Math.sin(t * 2.2);
    c.globalAlpha = pulse;
    text(c, 'Look at the screen to check in', cx, 600, 36, 600, AMBER);
    c.globalAlpha = 1;
    return;
  }

  if (state === 'scan') {
    c.save();
    c.translate(cx, 420);
    c.rotate(still ? 0 : t * 0.9);
    c.strokeStyle = AMBER;
    c.lineWidth = 8;
    c.setLineDash([34, 26]);
    c.beginPath();
    c.arc(0, 0, 230, 0, Math.PI * 2);
    c.stroke();
    c.restore();
    const phase = still ? 1 : (local % 1.6) / 1.6;
    const blink = !still && phase > 0.82 ? Math.sin(((phase - 0.82) / 0.18) * Math.PI) : 0;
    face(c, cx, 420, blink, '#e8edff');
    const seen = still ? 2 : Math.min(2, Math.floor(local / 1.6));
    text(c, 'Blink twice', cx, 800, 84, 0, '#fff');
    for (let i = 0; i < 2; i++) {
      c.fillStyle = i < seen ? AMBER : '#33406a';
      c.beginPath();
      c.arc(cx - 26 + i * 52, 860, 14, 0, Math.PI * 2);
      c.fill();
    }
    return;
  }

  if (state === 'pay') {
    const rows: [string, string][] = [
      ['26 days at ₹600', '₹15,600'],
      ['12 OT hours at ₹100', '₹1,200'],
      ['Advance taken back', '−₹2,000'],
    ];
    text(c, 'Ravi, December', 56, 200, 44, 700, '#fff', 'left');
    rows.forEach(([a, b], i) => {
      const p = still ? 1 : ease((local - i * 0.15) / 0.5);
      c.globalAlpha = p;
      const y = 310 + i * 110 + (1 - p) * 30;
      text(c, a, 56, y, 36, 400, '#b9c5e6', 'left');
      text(c, b, SCREEN_W - 56, y, 36, 600, '#fff', 'right');
      c.fillStyle = '#26345e';
      c.fillRect(56, y + 40, SCREEN_W - 112, 2);
    });
    c.globalAlpha = 1;
    c.fillStyle = AMBER;
    c.beginPath();
    c.roundRect(40, 690, SCREEN_W - 80, 200, 24);
    c.fill();
    const total = still ? 14800 : Math.round((14800 * ease((local - 0.5) / 1.1)) / 100) * 100;
    text(c, 'To pay', 80, 805, 46, 700, '#1a1405', 'left');
    text(c, rupees.format(total), SCREEN_W - 80, 820, 92, 0, '#1a1405', 'right');
    return;
  }

  // offline
  c.strokeStyle = AMBER;
  c.lineWidth = 16;
  c.lineCap = 'round';
  for (const r of [80, 150, 220]) {
    c.beginPath();
    c.arc(cx, 520, r, Math.PI * 1.22, Math.PI * 1.78);
    c.stroke();
  }
  c.fillStyle = AMBER;
  c.beginPath();
  c.arc(cx, 510, 18, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#ffd98a';
  c.beginPath();
  c.moveTo(cx - 200, 260);
  c.lineTo(cx + 200, 560);
  c.stroke();
  text(c, 'No internet', cx, 700, 88, 0, '#fff');
  const saved = still ? 3 : Math.min(3, 1 + Math.floor(local / 0.9));
  text(c, `${saved} ${saved === 1 ? 'punch' : 'punches'} saved`, cx, 770, 40, 600, AMBER);
  text(c, 'Sent when the connection is back', cx, 830, 32, 400, '#d8c49a');
}
