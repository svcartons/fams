import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { makeChallenge, type LivenessState } from '../frontend/src/modules/kiosk/liveness';
import { runChallenge } from '../frontend/src/modules/kiosk/runChallenge';
import { FaceCamera, FaceKit } from './modules/face-kit/src/FaceKitModule';
import { bestMatch, distance, type Person } from './src/match';
import webResults from './src/webResults.json';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Counts as the same result: far below the 0.1 or so that moving a face crop by one pixel makes. */
const SAME = 0.05;

function instruction(s: LivenessState, blinks: number, turns: string[]): string {
  if (s.status !== 'running') return '';
  if (s.step === 'baseline') return 'Look at the camera';
  if (s.step === 'blink') return `Blink ${blinks} ${blinks === 1 ? 'time' : 'times'} (${s.blinksSeen} seen)`;
  return `Turn your head ${turns[s.step === 'turn1' ? 0 : 1]}`;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Loading the face models…');
  const [lines, setLines] = useState<string[]>([]);
  // Faces stay in memory only: closing the app forgets them, and nothing is sent anywhere
  const [people, setPeople] = useState<Person[]>([]);
  const alive = useRef(true);

  const log = (line: string) => setLines((old) => [line, ...old].slice(0, 60));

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
    const name = `Person ${people.length + 1}`;
    setPeople([...people, { name, descriptors }]);
    setStatus(`${name} saved until the app closes`);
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
    const face = await oneFace(false);
    const who = bestMatch(face.descriptor, people);
    log(`Recognised ${who.label}, distance ${who.distance.toFixed(3)}, ${Date.now() - start} ms`);
    if (who.label === 'unknown') {
      setStatus('Not recognised');
      return;
    }
    const challenge = makeChallenge();
    const result = await runChallenge(challenge, who.label, {
      now: () => performance.now(),
      wait,
      detectFrame: async () => {
        const seen = await FaceKit.look();
        return { faces: seen.faces, points: seen.points ?? undefined, box: seen.box ?? undefined, eyes: seen.eyes ?? undefined };
      },
      verify: async (quick) => {
        const { faces } = await FaceKit.identify(quick);
        const only = faces.length === 1 ? faces[0] : undefined;
        if (!only?.descriptor) return { faces: faces.length };
        return { faces: 1, box: only.box, ...bestMatch(only.descriptor, people) };
      },
      cancelled: () => !alive.current,
      onState: (s) => setStatus(instruction(s, challenge.blinks, challenge.turns)),
    });
    const seconds = ((Date.now() - start) / 1000).toFixed(1);
    const text =
      result.kind === 'passed' ? `${who.label} passed in ${seconds} s` : `Failed after ${seconds} s: ${result.kind === 'failed' ? result.reason : 'stopped'}`;
    setStatus(text);
    log(text);
  });

  return (
    <View style={s.page}>
      <StatusBar style="dark" />
      <Text style={s.title}>FAMS face trial</Text>
      <Text style={s.small}>{FaceKit.device}</Text>
      {camera && <FaceCamera style={s.camera} onProblem={(e) => setStatus(e.nativeEvent.message)} />}
      <Text style={s.status} accessibilityLiveRegion="polite">{status}</Text>
      <View style={s.buttons}>
        <Button label="Compare with web" onPress={compare} off={!ready || busy} />
        {!camera && <Button label="Open camera" onPress={openCamera} off={!ready || busy} />}
        {camera && <Button label="Save a face" onPress={enrol} off={busy} />}
        {camera && <Button label="Check in" onPress={check} off={busy || people.length === 0} />}
        {camera && <Button label="Speed test" onPress={speed} off={busy} />}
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
  camera: { height: '42%', marginTop: 12, borderRadius: 8, overflow: 'hidden', backgroundColor: '#1C1917' },
  status: { fontSize: 20, fontWeight: '600', color: '#1C1917', marginVertical: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { backgroundColor: '#1D4ED8', borderRadius: 6, minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  off: { opacity: 0.4 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  log: { flex: 1, marginTop: 12 },
  line: { fontSize: 13, color: '#44403C', paddingVertical: 2 },
});
