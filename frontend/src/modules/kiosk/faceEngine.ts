/** face-api.js wrapper for the kiosk: model loading, the roster matcher and one detection pass. */
import * as faceapi from 'face-api.js';
import { assessFaceQuality } from '../../app/utils/faceQuality';
import type { KioskRuntimeSettings } from './settings';
import { loadEyeModel, measureEyes } from './eyeModel';

export type RosterEntry = {
  employeeCode: string;
  name: string;
  descriptor: number[];
  descriptors?: number[][];
};

export type DetectResult =
  | { kind: 'none' }
  | { kind: 'quality'; message: string }
  | { kind: 'multiface' }
  | { kind: 'match'; detection: faceapi.WithFaceDescriptor<faceapi.WithFaceLandmarks<{ detection: faceapi.FaceDetection }, faceapi.FaceLandmarks68>> };

/** The live check needs frames every 100 ms or so, which only the tiny detector manages. */
const liveOptions = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 });

const detectorOptions = (useTiny: boolean) =>
  useTiny
    ? new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })
    : new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 });

export async function loadModels(useTiny: boolean, liveness: boolean): Promise<void> {
  const loads: Promise<void>[] = [
    faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
    faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
  ];
  if (useTiny || liveness) loads.push(faceapi.nets.tinyFaceDetector.loadFromUri('/models'));
  if (liveness) loads.push(loadEyeModel().then(() => undefined));
  if (!useTiny) loads.push(faceapi.nets.ssdMobilenetv1.loadFromUri('/models'));
  await Promise.all(loads);
  if (liveness) {
    // The first inference is slow; run it now so it does not count as a lost face
    const blank = document.createElement('canvas');
    blank.width = blank.height = 320;
    await faceapi.detectAllFaces(blank, liveOptions()).withFaceLandmarks();
  }
}

/** Face points and eye openness, for the live check. */
export async function detectLandmarks(video: HTMLVideoElement) {
  const all = await faceapi.detectAllFaces(video, liveOptions()).withFaceLandmarks();
  const first = all[0];
  const eyes = all.length === 1 ? await measureEyes(video) : undefined;
  return { faces: all.length, points: first?.landmarks.positions, box: first?.detection.box, eyes };
}

/** Who is in front of the camera right now. */
export async function verifyFace(video: HTMLVideoElement, useTiny: boolean, matcher: faceapi.FaceMatcher) {
  // With the tiny detector, use the live-check options so boxes compare with the frames'
  const options = useTiny ? liveOptions() : detectorOptions(false);
  const all = await faceapi.detectAllFaces(video, options).withFaceLandmarks().withFaceDescriptors();
  if (all.length !== 1) return { faces: all.length };
  const match = matcher.findBestMatch(all[0].descriptor);
  return { faces: 1, box: all[0].detection.box, label: match.label, distance: match.distance };
}

/** A small JPEG of the current frame, kept small enough that ten fit in one sync request. */
export function captureSnapshot(video: HTMLVideoElement): string | undefined {
  if (!video.videoWidth) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = Math.round((320 * video.videoHeight) / video.videoWidth);
  const g = canvas.getContext('2d');
  if (!g) return undefined;
  g.drawImage(video, 0, 0, canvas.width, canvas.height);
  return [0.7, 0.4].map((q) => canvas.toDataURL('image/jpeg', q)).find((url) => url.length <= 90_000);
}

/** Builds the matcher for the enrolled roster and the employee-code-to-name map. */
export function buildMatcher(descriptors: RosterEntry[], threshold: number): { matcher: faceapi.FaceMatcher; names: Map<string, string> } {
  const names = new Map<string, string>();
  const labeled = descriptors
    .map((d) => {
      names.set(d.employeeCode, d.name);
      const vectors = (d.descriptors && d.descriptors.length > 0
        ? d.descriptors
        : d.descriptor
          ? [d.descriptor]
          : []
      ).filter((v) => Array.isArray(v) && v.length === 128);
      if (vectors.length === 0) return null;
      return new faceapi.LabeledFaceDescriptors(
        d.employeeCode,
        vectors.map((v) => new Float32Array(v)),
      );
    })
    .filter((x): x is faceapi.LabeledFaceDescriptors => !!x);
  return { matcher: new faceapi.FaceMatcher(labeled, threshold), names };
}

/** One detection pass: no face, a quality hint, several faces, or a face to match. */
export async function detect(
  video: HTMLVideoElement,
  rt: Pick<KioskRuntimeSettings, 'useTinyDetector' | 'multifaceAlert'>
): Promise<DetectResult> {
  const options = detectorOptions(rt.useTinyDetector);

  if (rt.multifaceAlert) {
    const all = await faceapi.detectAllFaces(video, options).withFaceLandmarks().withFaceDescriptors();
    if (all.length > 1) return { kind: 'multiface' as const };
    if (all.length === 0) return { kind: 'none' as const };
    const quality = assessFaceQuality(all[0], video.videoWidth, video.videoHeight, {
      minFaceRatio: 0.16,
      minScore: 0.5,
    });
    if (!quality.ok) return { kind: 'quality' as const, message: quality.message };
    return { kind: 'match' as const, detection: all[0] };
  }

  const detection = await faceapi
    .detectSingleFace(video, options)
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!detection) return { kind: 'none' as const };
  const quality = assessFaceQuality(detection, video.videoWidth, video.videoHeight, {
    minFaceRatio: 0.16,
    minScore: 0.5,
  });
  if (!quality.ok) return { kind: 'quality' as const, message: quality.message };
  return { kind: 'match' as const, detection };
}
