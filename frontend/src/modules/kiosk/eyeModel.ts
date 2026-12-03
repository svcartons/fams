/**
 * How open the eyes are, from MediaPipe's face model. Used only by the live check; face
 * recognition stays with face-api. Library and model are served by this site.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { eyeOpenness } from './liveness';

let model: Promise<FaceLandmarker> | null = null;

async function create(): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const created = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/mediapipe'), {
    baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
  });
  // The first run is slow; do it now so it does not count as a lost face
  const blank = document.createElement('canvas');
  blank.width = blank.height = 320;
  created.detectForVideo(blank, performance.now());
  return created;
}

export function loadEyeModel(): Promise<FaceLandmarker> {
  model ??= create().catch((err) => {
    model = null; // let "Retry scanner" try again
    throw err;
  });
  return model;
}

/** 1 = wide open, 0 = shut. Undefined when the model finds no face. */
export async function measureEyes(video: HTMLVideoElement): Promise<number | undefined> {
  const result = (await loadEyeModel()).detectForVideo(video, performance.now());
  return eyeOpenness(result.faceBlendshapes?.[0]?.categories);
}
