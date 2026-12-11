import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { drawScreen, SCREEN_H, SCREEN_W, type ScreenState } from './screen';

/** One camera position per chapter of the story. */
type Key = { cam: [number, number, number]; look: [number, number, number]; turn: number; x: number };

const WIDE: Key[] = [
  { cam: [0, 1.7, 6.4], look: [0, 1.35, 0], turn: -0.6, x: 1.45 },
  { cam: [0.2, 1.85, 3.9], look: [0, 1.75, 0], turn: -0.18, x: 0.8 },
  { cam: [0.8, 1.55, 4.4], look: [0, 1.65, 0], turn: 0.3, x: 0.85 },
  { cam: [-0.5, 2.3, 5.0], look: [0, 1.55, 0], turn: -0.4, x: 0.95 },
  { cam: [0, 1.05, 6.0], look: [0, 1.45, 0], turn: 0.6, x: 1.05 },
];
const NARROW: Key[] = [
  { cam: [0, 1.2, 7.4], look: [0, 0.75, 0], turn: -0.5, x: 0 },
  { cam: [0, 1.4, 4.6], look: [0, 1.05, 0], turn: -0.15, x: 0 },
  { cam: [0.6, 1.2, 5], look: [0, 1.0, 0], turn: 0.28, x: 0 },
  { cam: [-0.5, 1.9, 5.4], look: [0, 0.95, 0], turn: -0.38, x: 0 },
  { cam: [0, 0.8, 6.4], look: [0, 0.85, 0], turn: 0.6, x: 0 },
];
export const STATES: ScreenState[] = ['idle', 'scan', 'in', 'pay', 'offline'];
const GLOW: Record<ScreenState, string> = { idle: '#3d6bff', scan: '#f2b33d', in: '#1f9d62', pay: '#f2b33d', offline: '#f2b33d' };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

function radial(inner: string, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class KioskScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  private kiosk = new THREE.Group();
  private screenCtx: CanvasRenderingContext2D;
  private screenTex: THREE.CanvasTexture;
  private glow: THREE.MeshBasicMaterial;
  private keys = WIDE;
  private target = 0;
  private shown = 0;
  private pointer = new THREE.Vector2();
  private state: ScreenState = 'idle';
  private stateAt = 0;
  private settled = false;
  private start = performance.now();
  private frame = 0;
  private running = false;
  private still: boolean;
  private lookAt = new THREE.Vector3();

  constructor(private canvas: HTMLCanvasElement, still: boolean) {
    this.still = still;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor('#060b19');

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.fog = new THREE.Fog('#060b19', 7, 18);

    // lights: a cool key from the front, a warm lamp behind like the factory's sodium lights
    this.scene.add(new THREE.AmbientLight('#8ea2d8', 0.25));
    const key = new THREE.DirectionalLight('#dfe7ff', 1.6);
    key.position.set(-3, 5, 5);
    this.scene.add(key);
    const rim = new THREE.SpotLight('#ffb547', 60, 14, 0.5, 0.6);
    rim.position.set(3.5, 4.5, -3.5);
    rim.target.position.set(0, 1.4, 0);
    this.scene.add(rim, rim.target);

    // floor, its pool of light and the yellow walkway lines
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({ color: '#070e20', roughness: 0.6, metalness: 0.25, envMapIntensity: 0.25 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 7),
      new THREE.MeshBasicMaterial({ map: radial('rgba(70,110,255,0.3)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.004;
    this.kiosk.add(pool);
    for (const side of [-1.15, 1.15]) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 40), new THREE.MeshBasicMaterial({ color: '#f2b33d', toneMapped: false }));
      line.rotation.x = -Math.PI / 2;
      line.position.set(side, 0.006, -6);
      this.kiosk.add(line);
    }

    // the kiosk: base, post, tablet, screen, halo
    const metal = new THREE.MeshStandardMaterial({ color: '#1b2233', metalness: 0.85, roughness: 0.32 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.05, 64), metal);
    base.position.y = 0.025;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 1.0, 32), metal);
    post.position.y = 0.55;
    const tablet = new THREE.Group();
    tablet.position.y = 1.78;
    tablet.rotation.x = -0.1;
    const body = new THREE.Mesh(
      new RoundedBoxGeometry(1.22, 1.6, 0.08, 6, 0.06),
      new THREE.MeshPhysicalMaterial({ color: '#0e121b', metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.15 }),
    );
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.1), metal);
    mount.position.set(0, -0.15, -0.08);

    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = SCREEN_W;
    screenCanvas.height = SCREEN_H;
    this.screenCtx = screenCanvas.getContext('2d')!;
    this.screenTex = new THREE.CanvasTexture(screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenTex.anisotropy = 8;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 1.44), new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false }));
    screen.position.z = 0.0415;

    this.glow = new THREE.MeshBasicMaterial({ map: radial('rgba(255,255,255,0.9)'), color: GLOW.idle, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6), this.glow);
    halo.position.z = -0.12;

    tablet.add(halo, body, mount, screen);
    this.kiosk.add(base, post, tablet);
    this.scene.add(this.kiosk);
    this.paint(0);
  }

  /** 0 = first chapter, 4 = last; fractions sit between. */
  setProgress(p: number) {
    this.target = p;
    if (this.still) this.shown = Math.round(p);
  }

  setPointer(x: number, y: number) {
    this.pointer.set(x, y);
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.keys = width < 800 ? NARROW : WIDE;
  }

  play() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.tick();
      this.frame = requestAnimationFrame(loop);
    };
    loop();
  }

  pause() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  dispose() {
    this.pause();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const m = mesh.material as THREE.Material | undefined;
      if (m) {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }

  private paint(now: number) {
    const t = (now - this.start) / 1000;
    drawScreen(this.screenCtx, this.state, t, (now - this.stateAt) / 1000, this.still);
    this.screenTex.needsUpdate = true;
  }

  private tick() {
    const now = performance.now();
    if (!this.still) this.shown += (this.target - this.shown) * 0.08;
    const p = Math.min(this.keys.length - 1, Math.max(0, this.shown));
    const i = Math.min(this.keys.length - 2, Math.floor(p));
    const f = smooth(p - i);
    const a = this.keys[i];
    const b = this.keys[i + 1];

    const next = STATES[Math.round(Math.min(STATES.length - 1, Math.max(0, this.target)))];
    if (next !== this.state) {
      this.state = next;
      this.stateAt = now;
      this.settled = false;
      this.glow.color.set(GLOW[next]);
    }

    const t = (now - this.start) / 1000;
    const drift = this.still ? 0 : 1;
    this.camera.position.set(
      lerp(a.cam[0], b.cam[0], f) + this.pointer.x * 0.35 * drift,
      lerp(a.cam[1], b.cam[1], f) - this.pointer.y * 0.2 * drift,
      lerp(a.cam[2], b.cam[2], f),
    );
    this.lookAt.set(lerp(a.look[0], b.look[0], f), lerp(a.look[1], b.look[1], f), lerp(a.look[2], b.look[2], f));
    this.camera.lookAt(this.lookAt);
    this.kiosk.position.x = lerp(a.x, b.x, f);
    this.kiosk.rotation.y = lerp(a.turn, b.turn, f) + Math.sin(t * 0.5) * 0.04 * drift;
    this.glow.opacity = 0.5 + Math.sin(t * 1.4) * 0.08 * drift;

    // the screen only needs redrawing while something on it moves; the last frame is always drawn
    const busy = this.state === 'scan' || this.state === 'idle' || now - this.stateAt < 2500;
    if (busy || !this.settled) {
      this.paint(now);
      if (!busy) this.settled = true;
    }
    this.renderer.render(this.scene, this.camera);
  }
}
