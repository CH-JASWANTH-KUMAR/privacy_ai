import { isLocalAssetPath } from './face-detector';
import { isValidBoundingBox } from './redactor';
import type {
  DecodedRgbaImage,
  OcrEngineAdapter,
  OcrExtractionResult,
  OcrWord,
} from './types';

/**
 * On-device OCR adapter targeting `tesseract.js`.
 *
 * Security invariants:
 * - Strictly requires local/bundled worker, WASM core, and traineddata paths.
 *   Rejects remote `http://` or `https://` CDN URLs at runtime.
 * - Extracts word-level bounding boxes and confidence scores strictly in memory.
 * - Never logs raw OCR text.
 * - Terminates the worker cleanly on `dispose()`.
 */

export interface TesseractOcrOptions {
  /** Local/extension-bundled worker script path (no http/https URLs). */
  workerPath: string;
  /** Local/extension-bundled WASM core directory/path (no http/https URLs). */
  corePath: string;
  /** Local/extension-bundled traineddata directory path (no http/https URLs). */
  langPath: string;
  /** Language code (default: 'eng'). */
  language?: string;
  /** Allow remote paths ONLY for explicit offline/dev benchmarking. Default: false. */
  allowRemoteAssets?: boolean;
}

interface TesseractWordLike {
  text?: string;
  confidence?: number;
  bbox?: { x0?: number; y0?: number; x1?: number; y1?: number };
}

interface TesseractWorkerLike {
  recognize(image: unknown): Promise<{
    data?: {
      confidence?: number;
      words?: TesseractWordLike[];
    };
  }>;
  terminate(): Promise<unknown>;
}

interface TesseractModuleLike {
  createWorker(
    lang: string,
    oem?: number,
    options?: Record<string, unknown>,
  ): Promise<TesseractWorkerLike>;
}

/**
 * Creates a Tesseract.js `OcrEngineAdapter` with strict local-asset enforcement.
 * Dynamically imports `tesseract.js` only when `init()` is called.
 */
export function createTesseractOcrEngine(
  options: TesseractOcrOptions,
  loadModule?: () => Promise<TesseractModuleLike>,
): OcrEngineAdapter {
  const language = options.language ?? 'eng';
  const allowRemote = options.allowRemoteAssets === true;
  let worker: TesseractWorkerLike | null = null;

  return {
    version: `tesseract.js@${language}`,

    async init(): Promise<void> {
      if (!allowRemote) {
        if (
          !isLocalAssetPath(options.workerPath) ||
          !isLocalAssetPath(options.corePath) ||
          !isLocalAssetPath(options.langPath)
        ) {
          throw new Error(
            'REMOTE_ASSET_BLOCKED: Tesseract worker, core, and language paths must be local bundled assets.',
          );
        }
      }

      const loader =
        loadModule ??
        (async () => {
          const pkgName = 'tesseract.js';
          return (await import(/* @vite-ignore */ pkgName)) as unknown as TesseractModuleLike;
        });

      const tesseract = await loader();
      worker = await tesseract.createWorker(language, 1, {
        workerPath: options.workerPath,
        corePath: options.corePath,
        langPath: options.langPath,
        cacheMethod: 'none',
        logger: () => {
          // Intentionally suppress Tesseract progress logs to avoid leaking state.
        },
      });
    },

    async recognize(image: DecodedRgbaImage): Promise<OcrExtractionResult> {
      if (!worker) {
        throw new Error('OCR worker is not initialized.');
      }

      let recognitionInput: unknown = image;
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('2D canvas context unavailable for OCR.');
        }
        const copy = new Uint8ClampedArray(image.data.length);
        copy.set(image.data);
        ctx.putImageData(new ImageData(copy, image.width, image.height), 0, 0);
        recognitionInput = canvas;
      }

      const result = await worker.recognize(recognitionInput);
      const rawWords = result.data?.words ?? [];
      const words: OcrWord[] = [];

      for (const rawWord of rawWords) {
        const text = typeof rawWord.text === 'string' ? rawWord.text.trim() : '';
        if (!text) continue;
        const x0 = rawWord.bbox?.x0 ?? Number.NaN;
        const y0 = rawWord.bbox?.y0 ?? Number.NaN;
        const x1 = rawWord.bbox?.x1 ?? Number.NaN;
        const y1 = rawWord.bbox?.y1 ?? Number.NaN;
        const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
        if (!isValidBoundingBox(box, image.width, image.height)) {
          continue;
        }
        const conf =
          typeof rawWord.confidence === 'number' && Number.isFinite(rawWord.confidence)
            ? Math.max(0, Math.min(100, rawWord.confidence))
            : 0;
        words.push({ text, box, confidence: conf });
      }

      const averageConfidence =
        words.length > 0
          ? Math.round(
              (words.reduce((sum, w) => sum + w.confidence, 0) / words.length) * 100,
            ) / 100
          : 0;

      return {
        words,
        averageConfidence,
      };
    },

    async dispose(): Promise<void> {
      if (worker) {
        try {
          await worker.terminate();
        } finally {
          worker = null;
        }
      }
    },
  };
}
