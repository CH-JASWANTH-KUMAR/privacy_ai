import type { PrivacyCategory } from '../../../shared/contracts';
import type { DetailedPiiType } from '../detect-pii';

/**
 * Core types for AgentKavach's on-device visual privacy detection & redaction pipeline.
 *
 * Security invariants:
 * - Raw screenshot pixels and raw OCR text never appear in `VisualRedactionMetadata`.
 * - Face detection reports bounding box + confidence only (no identity recognition).
 * - Feature flag `enabled` defaults to `false` until independently validated.
 */

export interface VisualBoundingBox {
  /** Left coordinate in pixels (>= 0). */
  x: number;
  /** Top coordinate in pixels (>= 0). */
  y: number;
  /** Width in pixels (> 0). */
  width: number;
  /** Height in pixels (> 0). */
  height: number;
}

export interface DecodedRgbaImage {
  width: number;
  height: number;
  /** Length must equal `width * height * 4`. */
  data: Uint8ClampedArray;
}

export interface FaceDetectionResult {
  box: VisualBoundingBox;
  /** Confidence score in [0, 1]. */
  confidence: number;
}

/**
 * Internal word-level OCR output used strictly in memory for PII mapping.
 * Never logged or returned in safe metadata.
 */
export interface OcrWord {
  text: string;
  box: VisualBoundingBox;
  /** OCR confidence score in [0, 100] (matching Tesseract.js scale). */
  confidence: number;
}

/**
 * Internal line-level OCR output grouping words on the same horizontal baseline.
 */
export interface OcrLine {
  words: OcrWord[];
  /** Average word confidence in [0, 100]. */
  confidence: number;
}

export interface OcrExtractionResult {
  words: OcrWord[];
  lines?: OcrLine[];
  /** Overall OCR confidence in [0, 100]. */
  averageConfidence: number;
}

/**
 * Safe metadata describing a detected sensitive OCR text region.
 * Deliberately omits raw OCR text.
 */
export interface SensitiveTextRegion {
  box: VisualBoundingBox;
  type: DetailedPiiType;
  category: PrivacyCategory;
  /** Confidence score in [0, 100]. */
  confidence: number;
  source: 'ocr';
}

export interface RedactionRegion {
  box: VisualBoundingBox;
  kind: 'face' | 'pii_text';
  label: string;
  /** Confidence normalized to [0, 1]. */
  confidence: number;
  piiType?: DetailedPiiType;
  category?: PrivacyCategory;
}

export type VisualBlockCode =
  | 'FEATURE_DISABLED'
  | 'INVALID_INPUT'
  | 'USER_ACTION_REQUIRED'
  | 'CAPTURE_FAILED'
  | 'TAB_VALIDATION_FAILED'
  | 'REMOTE_ASSET_BLOCKED'
  | 'MODEL_INIT_FAILED'
  | 'IMAGE_DECODE_FAILED'
  | 'FACE_DETECTION_FAILED'
  | 'OCR_FAILED'
  | 'INVALID_BOUNDING_BOX'
  | 'REDACTION_FAILED'
  | 'VERIFICATION_FAILED'
  | 'ENCODE_FAILED'
  | 'PIPELINE_ERROR';

export interface VisualRedactionMetadata {
  facesDetected: number;
  sensitiveTextRegionsDetected: number;
  regionsRedacted: number;
  categoryCounts: Record<string, number>;
  /** Safe coordinates & confidence for faces (no identity/biometric templates). */
  faceBoxes: Array<{ box: VisualBoundingBox; confidence: number }>;
  /** Safe coordinates & category metadata for OCR PII regions (no raw text). */
  piiRegions: Array<{
    box: VisualBoundingBox;
    type: DetailedPiiType;
    category: PrivacyCategory;
    confidence: number;
  }>;
  /** Average OCR confidence in [0, 100], or null when OCR produced no words. */
  averageOcrConfidence: number | null;
  modelInitMs: number;
  processingDurationMs: number;
  verificationStatus: 'verified' | 'blocked';
  faceDetectorVersion: string;
  ocrEngineVersion: string;
  /** Explicit disclosures about scope and OCR limitations. */
  limitations: string[];
}

export type VisualRedactionResult =
  | {
      status: 'redacted';
      sanitizedImageDataUrl: string;
      width: number;
      height: number;
      metadata: VisualRedactionMetadata;
      verified: true;
    }
  | {
      status: 'blocked';
      code: VisualBlockCode;
      reason: string;
      metadata: Partial<VisualRedactionMetadata>;
    };

export interface VisualPrivacyConfig {
  /** Strictly `false` by default until independently validated. */
  enabled: boolean;
  /** Pixel padding added around each redacted box to cover anti-aliased edges. */
  redactionPaddingPx: number;
  /** Minimum face detector confidence in [0, 1]. */
  minFaceConfidence: number;
  /** Minimum OCR word confidence in [0, 100] (words below are still checked by PII regex when paired). */
  minOcrWordConfidence: number;
  /** Maximum accepted screenshot data URL length in bytes. */
  maxImageBytes: number;
  /** Maximum accepted image dimension (width or height) in pixels. */
  maxDimensionPx: number;
  /** Reject remote http(s) WASM/model/worker URLs at runtime. Always true by default. */
  requireLocalAssets: boolean;
}

export const DEFAULT_VISUAL_PRIVACY_CONFIG: Readonly<VisualPrivacyConfig> = {
  enabled: false,
  redactionPaddingPx: 4,
  minFaceConfidence: 0.45,
  minOcrWordConfidence: 20,
  maxImageBytes: 12 * 1024 * 1024, // 12 MB
  maxDimensionPx: 4_096,
  requireLocalAssets: true,
};

export const VISUAL_PIPELINE_LIMITATIONS: readonly string[] = [
  'OCR accuracy depends on font size, contrast, anti-aliasing, and image resolution; stylized or handwritten text may be missed.',
  'Face detection locates frontal and near-frontal faces only; heavily occluded or tiny profile faces may not be detected.',
  'PII classification reuses AgentKavach DOM regex/Luhn recognisers; names, addresses, and dates of birth are not detected.',
  'Does not detect non-text secrets such as QR codes, barcodes, signatures, or arbitrary images of documents without OCR-readable text.',
  'Feature remains disabled by default and is not connected to external AI requests until independently validated.',
];

export interface FaceDetectorAdapter {
  readonly version: string;
  init(): Promise<void>;
  detect(image: DecodedRgbaImage): Promise<FaceDetectionResult[]>;
  dispose(): Promise<void>;
}

export interface OcrEngineAdapter {
  readonly version: string;
  init(): Promise<void>;
  recognize(image: DecodedRgbaImage): Promise<OcrExtractionResult>;
  dispose(): Promise<void>;
}

export interface ImageCodecAdapter {
  decode(dataUrl: string): Promise<DecodedRgbaImage>;
  encodePng(image: DecodedRgbaImage): Promise<string>;
}
