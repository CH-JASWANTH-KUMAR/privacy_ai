/**
 * Public exports for AgentKavach's on-device visual privacy pipeline.
 *
 * IMPORTANT:
 * - Feature is DISABLED by default (`DEFAULT_VISUAL_PRIVACY_CONFIG.enabled === false`).
 * - Do not integrate sanitised screenshots into cloud AI requests until
 *   independently validated with bundled local assets.
 * - Never log or persist raw screenshots or raw OCR text.
 */

export {
  DEFAULT_VISUAL_PRIVACY_CONFIG,
  VISUAL_PIPELINE_LIMITATIONS,
  type VisualBoundingBox,
  type DecodedRgbaImage,
  type FaceDetectionResult,
  type OcrWord,
  type OcrLine,
  type OcrExtractionResult,
  type SensitiveTextRegion,
  type RedactionRegion,
  type VisualBlockCode,
  type VisualRedactionMetadata,
  type VisualRedactionResult,
  type VisualPrivacyConfig,
  type FaceDetectorAdapter,
  type OcrEngineAdapter,
  type ImageCodecAdapter,
} from './types';
export {
  captureVisibleViewport,
  validateScreenshotInput,
  type TabSnapshot,
  type CaptureTabsApi,
  type CaptureViewportOptions,
  type CaptureViewportResult,
  type ScreenshotInputValidationResult,
} from './capture';
export {
  createMediaPipeFaceDetector,
  isLocalAssetPath,
  type MediaPipeFaceDetectorOptions,
} from './face-detector';
export {
  createTesseractOcrEngine,
  type TesseractOcrOptions,
} from './ocr-engine';
export {
  groupWordsIntoLines,
  mapOcrToSensitiveRegions,
} from './pii-mapper';
export {
  OPAQUE_MASK_RGBA,
  isValidBoundingBox,
  clampAndPadBox,
  applyOpaqueMasks,
  verifyRedactedPixels,
  createBrowserCanvasCodec,
  type ClampedBox,
  type AppliedRedaction,
} from './redactor';
export {
  sanitizeScreenshot,
  type VisualPipelineDependencies,
} from './pipeline';
