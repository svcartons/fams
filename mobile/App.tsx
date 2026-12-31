import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { makeChallenge, type LivenessState, type Pt } from '../frontend/src/modules/kiosk/liveness';
import { runChallenge } from '../frontend/src/modules/kiosk/runChallenge';
import { FaceCamera, FaceKit } from './modules/face-kit/src/FaceKitModule';
import { bestMatch, distance, type Person } from './src/match';
import webResults from './src/webResults.json';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

const VERSION = 5;
/** Who is standing in front of the camera, chosen by the tester, so that the app keeps the score. */
const WHO = ['Me', 'Other person', 'Photo', 'Video'] as const;
type Who = (typeof WHO)[number];
type Score = Record<Who, { tries: number; in: number }>;
const NO_SCORE: Score = { Me: { tries: 0, in: 0 }, 'Other person': { tries: 0, in: 0 }, Photo: { tries: 0, in: 0 }, Video: { tries: 0, in: 0 } };

/** Counts as the same result: far below the 0.1 or so that moving a face crop by one pixel makes. */
const SAME = 0.05;

/**
 * Trial rules, easier than the web kiosk: 1 or 2 blinks instead of up to 5, one natural blink
 * forgiven, and more time. The two random head turns and the same-person checks stay.
 */
const MAX_BLINKS = 2;
const RULES = { extraBlinks: 1, timeoutMs: 20000 };

/** Box around the 68 points. The two detectors draw their own boxes differently; this one compares. */
function around(points: Pt[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** `forward`: the head has come back to the front since the first turn. */
function instruction(s: LivenessState, blinks: number, turns: string[], forward: boolean): string {
  if (s.status === 'passed') return 'Look at the camera, almost done';
  if (s.status === 'failed') return '';
  if (s.step === 'baseline') return 'Look at the camera';
  if (s.step === 'blink') return `Blink ${blinks} ${blinks === 1 ? 'time' : 'times'} (${s.blinksSeen} seen)`;
  if (s.step === 'turn1') return `Turn your head ${turns[0]}, then stop`;
  return forward ? `Turn your head ${turns[1]}, then stop` : 'Now face forward';
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Loading the face models…');
  const [lines, setLines] = useState<string[]>([]);
  // Faces stay in memory only: closing the app forgets them, and nothing is sent anywhere
  const [people, setPeople] = useState<Person[]>([]);
  const [testing, setTesting] = useState<Who>('Me');
  const [score, setScore] = useState(NO_SCORE);
  const alive = useRef(true);

  const log = (line: string) => setLines((old) => [line, ...old].slice(0, 200));

  useEffect(() => {
    alive.current = true;
    FaceKit.load()
      .then(({ ms }) => {
        setReady(true);
        setStatus('Ready');
        log(`Models loaded in ${(ms / 1000).toFixed(1)} s`);
      })
      .catch((e) => setStatus(`Could not load the models: ${problem(e)}`));
    return () => {
      alive.current = false;
    };
  }, []);

  const run = (work: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setStatus(problem(e));
    } finally {
      setBusy(false);
    }
  };

  const compare = run(async () => {
    let same = 0;
    let total = 0;
    for (const [name, web] of Object.entries(webResults)) {
      for (const kind of ['ssd', 'tiny'] as const) {
        const { faces, ms } = await FaceKit.identifyTestPicture(name, kind === 'tiny');
        const mine = faces[0]?.descriptor;
        const gap = faces.length === 1 && mine ? distance(mine, web[kind]) : Infinity;
        total += 1;
        if (gap < SAME) same += 1;
        log(`${name} ${kind}: ${Number.isFinite(gap) ? gap.toFixed(4) : `${faces.length} faces`}, ${ms.toFixed(0)} ms`);
      }
    }
    setStatus(`${same} of ${total} match the web`);
  });

  const openCamera = run(async () => {
    const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
    if (answer !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Allow the camera in the phone settings');
    setCamera(true);
    setStatus('Look at the camera');
  });

  const oneFace = async (fast: boolean) => {
    const seen = await FaceKit.identify(fast);
    const face = seen.faces[0];
    if (seen.faces.length !== 1 || !face?.descriptor) throw new Error(`Needs one face, saw ${seen.faces.length}`);
    return { ...seen, box: face.box, descriptor: face.descriptor };
  };

  const enrol = run(async () => {
    const descriptors: number[][] = [];
    for (let i = 0; i < 3; i++) {
      setStatus(`Hold still, ${i + 1} of 3`);
      descriptors.push((await oneFace(false)).descriptor);
      await wait(400);
    }
    // Only one face at a time: a second saved face would let that person in and spoil the test
    setPeople([{ name: 'the saved face', descriptors }]);
    setScore(NO_SCORE);
    setTesting('Me');
    log('Face saved. Earlier faces are forgotten and the score starts again');
    setStatus('Your face is saved until the app closes');
  });

  const copy = run(async () => {
    const counts = WHO.map((w) => `${w}: ${score[w].in} of ${score[w].tries} got in`);
    const text = [`FAMS face trial, version ${VERSION}`, FaceKit.device, new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), '', ...counts, '', 'Newest first:', ...lines].join('\n');
    if (!(await FaceKit.copy(text))) throw new Error('Could not copy. Send a screenshot instead');
    setStatus('Copied. Now paste it in the chat');
  });

  const speed = run(async () => {
    for (const fast of [false, true]) {
      const times: number[] = [];
      for (let i = 0; i < 10; i++) times.push((await oneFace(fast)).ms);
      log(`${fast ? 'Fast' : 'Main'} detector: middle ${middle(times).toFixed(0)} ms, slowest ${Math.max(...times).toFixed(0)} ms`);
    }
    const looks: number[] = [];
    for (let i = 0; i < 20; i++) looks.push((await FaceKit.look()).ms);
    log(`One look for blinks: middle ${middle(looks).toFixed(0)} ms, slowest ${Math.max(...looks).toFixed(0)} ms`);
    setStatus('Speed test done');
  });

  const check = run(async () => {
    const start = Date.now();
    const count = (gotIn: boolean) => {
      setScore((old) => ({ ...old, [testing]: { tries: old[testing].tries + 1, in: old[testing].in + (gotIn ? 1 : 0) } }));
      log(`${testing.toUpperCase()}: ${gotIn ? 'GOT IN' : 'refused'}`);
    };
    const face = await oneFace(false);
    const who = bestMatch(face.descriptor, people);
    log(`Recognised ${who.label}, distance ${who.distance.toFixed(3)}, ${Date.now() - start} ms`);
    if (who.label === 'unknown') {
      count(false);
      setStatus('Refused: not recognised');
      return;
    }
    const challenge = { ...makeChallenge(), blinks: 1 + Math.floor(Math.random() * MAX_BLINKS) };
    let step = 'baseline';
    const steps: string[] = [];
    const reached = (name: string) => {
      if (name !== step) steps.push(`${name} ${((Date.now() - start) / 1000).toFixed(1)} s`);
      step = name;
    };
    let forward = false;
    let seenLast = '';
    const result = await runChallenge(challenge, who.label, {
      now: () => performance.now(),
      wait,
      detectFrame: async () => {
        const seen = await FaceKit.look();
        seenLast = `${seen.faces} faces, eyes ${seen.eyes == null ? 'not found' : 'found'}`;
        return { faces: seen.faces, points: seen.points ?? undefined, box: seen.points ? around(seen.points) : undefined,
          // Far to the side the eyes cannot be measured. Turning needs only the head, so it still counts as a face;
          // 0 (shut) means this look can never be used as a straight one
          eyes: seen.eyes ?? (seen.faces === 1 && step.startsWith('turn') ? 0 : undefined) };
      },
      verify: async (quick) => {
        const { faces } = await FaceKit.identify(quick);
        if (!quick) seenLast = `${faces.length} faces, main detector`;
        const only = faces.length === 1 ? faces[0] : undefined;
        if (!only?.descriptor) return { faces: faces.length };
        return { faces: 1, box: around(only.points), ...bestMatch(only.descriptor, people) };
      },
      cancelled: () => !alive.current,
      onState: (s) => {
        if (s.status === 'running') {
          reached(s.step);
          if (s.step === 'turn2' && s.frontal) forward = true;
        } else if (s.status === 'passed') {
          reached('looking back');
        }
        setStatus(instruction(s, challenge.blinks, challenge.turns, forward));
      },
    }, RULES);
    const seconds = ((Date.now() - start) / 1000).toFixed(1);
    const text =
      result.kind === 'passed' ? `Got in after ${seconds} s` : `Refused after ${seconds} s: ${result.kind === 'failed' ? result.reason : 'stopped'}`;
    setStatus(text);
    // Where it stopped and what the camera saw last, to tell a fault from a worker's mistake
    if (result.kind === 'failed') log(`Stopped at: ${step}. Asked: ${challenge.blinks} blinks, ${challenge.turns.join(', ')}. Last look: ${seenLast}`);
    log(`Steps began: ${steps.join(', ') || 'none'}`);
    log(text);
    if (result.kind !== 'cancelled') count(result.kind === 'passed');
  });

  return (
    <View style={s.page}>
      <StatusBar style="dark" />
      <Text style={s.title}>FAMS face trial, version {VERSION}</Text>
      <Text style={s.small}>{FaceKit.device}</Text>
      {camera && <FaceCamera style={s.camera} onProblem={(e) => setStatus(e.nativeEvent.message)} />}
      <Text style={s.status} accessibilityLiveRegion="polite">{status}</Text>
      {camera && (
        <View style={s.who} accessibilityRole="radiogroup" accessibilityLabel="Who is trying?">
          {WHO.map((w) => (
            <Pressable key={w} accessibilityRole="radio" accessibilityState={{ checked: w === testing }} disabled={busy} onPress={() => setTesting(w)} style={[s.chip, w === testing && s.chipOn]}>
              <Text style={[s.chipText, w === testing && s.chipTextOn]}>{w}</Text>
              <Text style={[s.chipScore, w === testing && s.chipTextOn]}>{score[w].in} of {score[w].tries} in</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={s.buttons}>
        <Button label="Compare with web" onPress={compare} off={!ready || busy} />
        {!camera && <Button label="Open camera" onPress={openCamera} off={!ready || busy} />}
        {camera && <Button label="Save my face" onPress={enrol} off={busy} />}
        {camera && <Button label="Check in" onPress={check} off={busy || people.length === 0} />}
        {camera && <Button label="Speed test" onPress={speed} off={busy} />}
      </View>
      <View style={s.results}>
        <Text style={s.resultsTitle}>Test results</Text>
        <Pressable accessibilityRole="button" disabled={busy || lines.length === 0} onPress={copy} style={[s.copy, (busy || lines.length === 0) && s.off]}>
          <Text style={s.copyText}>Copy results</Text>
        </Pressable>
      </View>
      <ScrollView style={s.log}>
        {lines.map((line, i) => (
          <Text key={lines.length - i} style={s.line} selectable>{line}</Text>
        ))}
      </ScrollView>
    </View>
  );
}

function Button({ label, onPress, off }: { label: string; onPress(): void; off: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={off} onPress={onPress} style={[s.button, off && s.off]}>
      <Text style={s.buttonText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F5F5F4', paddingTop: 48, paddingHorizontal: 16, paddingBottom: 24 },
  title: { fontSize: 22, fontWeight: '600', color: '#1C1917' },
  small: { fontSize: 13, color: '#57534E' },
  camera: { height: '36%', marginTop: 12, borderRadius: 8, overflow: 'hidden', backgroundColor: '#1C1917' },
  status: { fontSize: 20, fontWeight: '600', color: '#1C1917', marginVertical: 12 },
  who: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  chip: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 6, borderWidth: 1, borderColor: '#A8A29E', backgroundColor: '#FFFFFF' },
  chipOn: { backgroundColor: '#1C1917', borderColor: '#1C1917' },
  chipText: { fontSize: 13, fontWeight: '600', color: '#1C1917' },
  chipScore: { fontSize: 12, color: '#57534E' },
  chipTextOn: { color: '#FFFFFF' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { backgroundColor: '#1D4ED8', borderRadius: 6, minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  off: { opacity: 0.4 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  results: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingTop: 8, borderTopWidth: 1, borderColor: '#D6D3D1' },
  resultsTitle: { fontSize: 16, fontWeight: '600', color: '#1C1917' },
  copy: { minHeight: 48, paddingHorizontal: 18, justifyContent: 'center', borderRadius: 6, borderWidth: 1.5, borderColor: '#1D4ED8', backgroundColor: '#FFFFFF' },
  copyText: { fontSize: 16, fontWeight: '600', color: '#1D4ED8' },
  log: { flex: 1, marginTop: 4 },
  line: { fontSize: 13, color: '#44403C', paddingVertical: 2 },
});
