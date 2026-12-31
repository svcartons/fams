import { NativeModule, requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
export type NativeFace = { box: Box; score: number; points: Pt[]; descriptor: number[] | null };
export type Look = { faces: number; box?: Box | null; points?: Pt[] | null; eyes?: number | null; ms: number };

declare class FaceKitModule extends NativeModule<{}> {
  readonly device: string;
  copy(text: string): Promise<boolean>;
  load(): Promise<{ ms: number }>;
  look(): Promise<Look>;
  identify(fast: boolean): Promise<{ faces: NativeFace[]; width: number; height: number; ms: number }>;
  identifyTestPicture(name: string, fast: boolean): Promise<{ faces: NativeFace[]; ms: number }>;
}

export const FaceKit = requireNativeModule<FaceKitModule>('FaceKit');

export const FaceCamera = requireNativeView<
  ViewProps & { onProblem?: (e: { nativeEvent: { message: string } }) => void }
>('FaceKit');
