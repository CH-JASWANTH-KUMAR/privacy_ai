import { isValidBoundingBox } from './redactor';
import type {
  DecodedRgbaImage,
  FaceDetectionResult,
  FaceDetectorAdapter,
} from './types';

/**
 * On-device face detection adapter targeting `@mediapipe/tasks-vision`.
 *
 * Security invariants:
 * - Strictly requires local/bundled WASM and model asset paths. Rejects any
 *   remote `http://` or `https://` CDN URLs at runtime.
 * - Reports bounding box coordinates and confidence only (no facial landmarks,
 *   embeddings, or identity recognition).
 * - Cleans up detector resources cleanly via `dispose()`.
 */

export interface MediaPipeFaceDetectorOptions {
  /** Local/extension-bundled path to MediaPipe WASM files directory (no http/https URLs). */
  wasmAssetsPath: string;
  /** Local/extension-bundled path to the BlazeFace `.tflite` model file (no http/https URLs). */
  modelAssetPath: string;
  /** Minimum detection confidence in [0, 1]. Default: 0.45. */
  minDetectionConfidence?: number;
  /** Delegate preference. Default: 'CPU' for broad deterministic extension compatibility. */
  delegate?: 'CPU' | 'GPU';
  /** Allow remote paths ONLY for explicit offline/dev benchmarking. Default: false. */
  allowRemoteAssets?: boolean;
}

const REMOTE_URL_PATTERN = /^(?:https?:)?\/\//i;

/**
 * Returns true when an asset path is local/bundled (not a remote CDN URL).
 */
export function isLocalAssetPath(assetPath: string): boolean {
  if (typeof assetPath !== 'string' || assetPath.trim().length === 0) {
    return false;
  }
  const trimmed = assetPath.trim();
  if (REMOTE_URL_PATTERN.test(trimmed)) {
    return false;
  }
  return true;
}

interface MediaPipeDetectionLike {
  boundingBox?: {
    originX?: number;
    originY?: number;
    width?: number;
    height?: number;
  };
  categories?: Array<{ score?: number }>;
}

interface MediaPipeFaceDetectorLike {
  detect(image: unknown): { detections?: MediaPipeDetectionLike[] };
  close(): void;
}

interface MediaPipeModuleLike {
  FilesetResolver: {
    forVisionTasks(wasmPath: string): Promise<unknown>;
  };
  FaceDetector: {
    createFromOptions(
      vision: unknown,
      options: Record<string, unknown>,
    ): Promise<MediaPipeFaceDetectorLike>;
  };
}

/**
 * Creates a MediaPipe Tasks Vision `FaceDetectorAdapter`.
 * Dynamically imports `@mediapipe/tasks-vision` only when `init()` is called so
 * the browser extension stays lightweight and never downloads remote scripts.
 */
export function createMediaPipeFaceDetector(
  options: MediaPipeFaceDetectorOptions,
  loadModule?: () => Promise<MediaPipeModuleLike>,
): FaceDetectorAdapter {
  const minConfidence = options.minDetectionConfidence ?? 0.45;
  const allowRemote = options.allowRemoteAssets === true;
  let detector: MediaPipeFaceDetectorLike | null = null;

  return {
    version: 'mediapipe-tasks-vision@face-detector',

    async init(): Promise<void> {
      if (!allowRemote) {
        if (!isLocalAssetPath(options.wasmAssetsPath) || !isLocalAssetPath(options.modelAssetPath)) {
          throw new Error('REMOTE_ASSET_BLOCKED: MediaPipe WASM/model paths must be local bundled assets.');
        }
      }

      const loader =
        loadModule ??
        (async () => {
          // Optional peer dependency resolved lazily at runtime when bundled.
          const pkgName = '@mediapipe/tasks-vision';
          return (await import(/* @vite-ignore */ pkgName)) as unknown as MediaPipeModuleLike;
        });

      const visionModule = await loader();
      const fileset = await visionModule.FilesetResolver.forVisionTasks(options.wasmAssetsPath);
      detector = await visionModule.FaceDetector.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: options.modelAssetPath,
          delegate: options.delegate ?? 'CPU',
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: minConfidence,
      });
    },

    async detect(image: DecodedRgbaImage): Promise<FaceDetectionResult[]> {
      if (!detector) {
        throw new Error('Face detector is not initialized.');
      }

      if (typeof ImageData === 'undefined') {
        throw new Error('ImageData API unavailable in this environment.');
      }

      const copy = new Uint8ClampedArray(image.data.length);
      copy.set(image.data);
      const imageData = new ImageData(copy, image.width, image.height);
      const raw = detector.detect(imageData);
      const results: FaceDetectionResult[] = [];

      for (const detection of raw.detections ?? []) {
        const bb = detection.boundingBox;
        const box = {
          x: bb?.originX ?? Number.NaN,
          y: bb?.originY ?? Number.NaN,
          width: bb?.width ?? Number.NaN,
          height: bb?.height ?? Number.NaN,
        };
        const score = detection.categories?.[0]?.score ?? 0;

        if (!isValidBoundingBox(box, image.width, image.height)) {
          continue;
        }
        if (score >= minConfidence) {
          results.push({
            box,
            confidence: Math.round(score * 10_000) / 10_000,
          });
        }
      }

      return results;
    },

    async dispose(): Promise<void> {
      if (detector) {
        try {
          detector.close();
        } finally {
          detector = null;
        }
      }
    },
  };
}
