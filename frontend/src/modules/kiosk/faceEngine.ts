/** face-api.js wrapper for the kiosk: model loading, the roster matcher and one detection pass. */
import * as faceapi from 'face-api.js';
import { assessFaceQuality } from '../../app/utils/faceQuality';
import type { KioskRuntimeSettings } from './settings';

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

export async function loadModels(useTiny: boolean): Promise<void> {
const loads: Promise<void>[] = [
    faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
    faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
  ];
  if (useTiny) {
    loads.push(faceapi.nets.tinyFaceDetector.loadFromUri('/models'));
  } else {
    loads.push(faceapi.nets.ssdMobilenetv1.loadFromUri('/models'));
  }
  await Promise.all(loads);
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
  const options = rt.useTinyDetector
    ? new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })
    : new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 });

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
