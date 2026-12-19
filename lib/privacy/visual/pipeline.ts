import { validateScreenshotInput } from './capture';
import { mapOcrToSensitiveRegions } from './pii-mapper';
import {
  applyOpaqueMasks,
  isValidBoundingBox,
  verifyRedactedPixels,
} from './redactor';
import {
  DEFAULT_VISUAL_PRIVACY_CONFIG,
  VISUAL_PIPELINE_LIMITATIONS,
  type DecodedRgbaImage,
  type FaceDetectorAdapter,
  type ImageCodecAdapter,
  type OcrEngineAdapter,
  type RedactionRegion,
  type VisualBlockCode,
  type VisualPrivacyConfig,
  type VisualRedactionMetadata,
  type VisualRedactionResult,
} from './types';

/**
 * End-to-end fail-closed visual privacy redaction pipeline.
 *
 * Pipeline stages:
 *   1. Feature gate check (disabled by default until independently validated)
 *   2. Screenshot input validation (base64 PNG/JPEG/WEBP, size cap)
 *   3. Image decode & dimension bounds check
 *   4. Model initialization (face detector + OCR engine; remote CDN blocked)
 *   5. On-device face detection (bounding box + confidence only)
 *   6. On-device OCR extraction (word-level boxes, never logged)
 *   7. PII classification via existing `detectPiiInText()` (zero duplication)
 *   8. Bounding-box validation
 *   9. Solid opaque pixel masking (never blur alone)
 *  10. Output pixel verification (every masked pixel checked)
 *  11. PNG encoding & safe-metadata assembly
 *  12. Resource cleanup + transient buffer zeroing in `finally`
 *
 * On ANY error in ANY stage, returns `{ status: 'blocked', ... }` — NEVER
 * falls back to returning the original screenshot.
 */

export interface VisualPipelineDependencies {
  faceDetector: FaceDetectorAdapter;
  ocrEngine: OcrEngineAdapter;
  codec: ImageCodecAdapter;
  config?: Partial<VisualPrivacyConfig>;
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function buildBlocked(
  code: VisualBlockCode,
  reason: string,
  partial: Partial<VisualRedactionMetadata> = {},
): VisualRedactionResult {
  return {
    status: 'blocked',
    code,
    reason,
    metadata: {
      verificationStatus: 'blocked',
      limitations: [...VISUAL_PIPELINE_LIMITATIONS],
      ...partial,
    },
  };
}

function classifyInitError(err: unknown): VisualBlockCode {
  if (err instanceof Error && err.message.includes('REMOTE_ASSET_BLOCKED')) {
    return 'REMOTE_ASSET_BLOCKED';
  }
  return 'MODEL_INIT_FAILED';
}

function zeroBuffer(image: DecodedRgbaImage | null): void {
  if (image?.data) {
    image.data.fill(0);
  }
}

/**
 * Runs the complete local visual-redaction pipeline on a screenshot data URL.
 */
export async function sanitizeScreenshot(
  imageDataUrl: unknown,
  deps: VisualPipelineDependencies,
): Promise<VisualRedactionResult> {
  const startTotal = nowMs();
  const config: VisualPrivacyConfig = {
    ...DEFAULT_VISUAL_PRIVACY_CONFIG,
    ...deps.config,
  };

  if (!config.enabled) {
    return buildBlocked(
      'FEATURE_DISABLED',
      'On-device visual redaction is disabled by default until independently validated.',
    );
  }

  const inputCheck = validateScreenshotInput(imageDataUrl, config.maxImageBytes);
  if (!inputCheck.valid || typeof imageDataUrl !== 'string') {
    return buildBlocked(
      'INVALID_INPUT',
      inputCheck.reason ?? 'Invalid screenshot input.',
    );
  }

  let decoded: DecodedRgbaImage | null = null;
  let redactedImage: DecodedRgbaImage | null = null;
  let modelInitMs = 0;

  try {
    // 1. Decode image into RGBA pixels.
    try {
      decoded = await deps.codec.decode(imageDataUrl);
    } catch {
      return buildBlocked('IMAGE_DECODE_FAILED', 'Screenshot could not be decoded locally.');
    }

    if (
      !decoded ||
      !Number.isInteger(decoded.width) ||
      !Number.isInteger(decoded.height) ||
      decoded.width <= 0 ||
      decoded.height <= 0 ||
      decoded.width > config.maxDimensionPx ||
      decoded.height > config.maxDimensionPx ||
      decoded.data.length !== decoded.width * decoded.height * 4
    ) {
      return buildBlocked(
        'IMAGE_DECODE_FAILED',
        'Decoded screenshot dimensions or pixel buffer are invalid.',
      );
    }

    // 2. Initialize face detector and OCR engine.
    const initStart = nowMs();
    try {
      await deps.faceDetector.init();
      await deps.ocrEngine.init();
    } catch (err) {
      modelInitMs = Math.round((nowMs() - initStart) * 100) / 100;
      const code = classifyInitError(err);
      return buildBlocked(
        code,
        code === 'REMOTE_ASSET_BLOCKED'
          ? 'Remote CDN model/runtime assets are blocked. Use local bundled assets only.'
          : 'Local visual privacy model initialization failed.',
        { modelInitMs },
      );
    }
    modelInitMs = Math.round((nowMs() - initStart) * 100) / 100;

    // 3. Detect faces (bounding boxes + confidence only).
    let rawFaces;
    try {
      rawFaces = await deps.faceDetector.detect(decoded);
    } catch {
      return buildBlocked('FACE_DETECTION_FAILED', 'Local face detection failed.', {
        modelInitMs,
      });
    }

    // 4. Extract OCR words & bounding boxes.
    let ocrResult;
    try {
      ocrResult = await deps.ocrEngine.recognize(decoded);
    } catch {
      return buildBlocked('OCR_FAILED', 'Local OCR extraction failed.', {
        modelInitMs,
      });
    }

    // 5. Validate face bounding boxes and filter by confidence.
    const faceBoxes: Array<{ box: RedactionRegion['box']; confidence: number }> = [];
    const regions: RedactionRegion[] = [];
    const categoryCounts: Record<string, number> = {};

    for (const face of rawFaces) {
      if (!isValidBoundingBox(face.box, decoded.width, decoded.height)) {
        return buildBlocked(
          'INVALID_BOUNDING_BOX',
          'Face detector returned an invalid bounding box.',
          { modelInitMs },
        );
      }
      if (face.confidence >= config.minFaceConfidence) {
        faceBoxes.push({ box: face.box, confidence: face.confidence });
        regions.push({
          box: face.box,
          kind: 'face',
          label: 'FACE',
          confidence: face.confidence,
        });
        categoryCounts.face = (categoryCounts.face ?? 0) + 1;
      }
    }

    // 6. Reuse AgentKavach's existing `detectPiiInText()` on OCR lines.
    const piiRegions = mapOcrToSensitiveRegions(ocrResult);
    for (const pii of piiRegions) {
      if (!isValidBoundingBox(pii.box, decoded.width, decoded.height)) {
        return buildBlocked(
          'INVALID_BOUNDING_BOX',
          'OCR PII mapper produced an invalid bounding box.',
          { modelInitMs },
        );
      }
      regions.push({
        box: pii.box,
        kind: 'pii_text',
        label: pii.type.toUpperCase(),
        confidence: Math.max(0, Math.min(1, pii.confidence / 100)),
        piiType: pii.type,
        category: pii.category,
      });
      categoryCounts[pii.type] = (categoryCounts[pii.type] ?? 0) + 1;
    }

    // 7. Apply solid opaque masks (never blur alone).
    let applied;
    try {
      const masked = applyOpaqueMasks(decoded, regions, config.redactionPaddingPx);
      redactedImage = masked.redactedImage;
      applied = masked.applied;
    } catch (err) {
      const code =
        err instanceof Error && err.message === 'INVALID_BOUNDING_BOX'
          ? 'INVALID_BOUNDING_BOX'
          : 'REDACTION_FAILED';
      return buildBlocked(code, 'Visual redaction failed to mask sensitive regions.', {
        modelInitMs,
      });
    }

    // 8. Verify every pixel inside every applied mask matches OPAQUE_MASK_RGBA.
    const verification = verifyRedactedPixels(redactedImage, applied);
    if (!verification.verified) {
      return buildBlocked(
        'VERIFICATION_FAILED',
        'Output pixel verification failed; redacted image was withheld fail-closed.',
        { modelInitMs },
      );
    }

    // 9. Encode sanitised PNG data URL.
    let sanitizedImageDataUrl: string;
    try {
      sanitizedImageDataUrl = await deps.codec.encodePng(redactedImage);
    } catch {
      return buildBlocked('ENCODE_FAILED', 'Failed to encode sanitised screenshot.', {
        modelInitMs,
      });
    }

    const processingDurationMs = Math.round((nowMs() - startTotal) * 100) / 100;

    const metadata: VisualRedactionMetadata = {
      facesDetected: faceBoxes.length,
      sensitiveTextRegionsDetected: piiRegions.length,
      regionsRedacted: applied.length,
      categoryCounts,
      faceBoxes,
      piiRegions: piiRegions.map((p) => ({
        box: p.box,
        type: p.type,
        category: p.category,
        confidence: p.confidence,
      })),
      averageOcrConfidence:
        ocrResult.words.length > 0 ? ocrResult.averageConfidence : null,
      modelInitMs,
      processingDurationMs,
      verificationStatus: 'verified',
      faceDetectorVersion: deps.faceDetector.version,
      ocrEngineVersion: deps.ocrEngine.version,
      limitations: [...VISUAL_PIPELINE_LIMITATIONS],
    };

    return {
      status: 'redacted',
      sanitizedImageDataUrl,
      width: redactedImage.width,
      height: redactedImage.height,
      metadata,
      verified: true,
    };
  } catch {
    return buildBlocked(
      'PIPELINE_ERROR',
      'Unexpected error in visual redaction pipeline; screenshot blocked fail-closed.',
      { modelInitMs },
    );
  } finally {
    // Release native/worker resources and wipe transient raw pixel buffers.
    zeroBuffer(decoded);
    zeroBuffer(redactedImage);
    await Promise.allSettled([
      deps.faceDetector.dispose(),
      deps.ocrEngine.dispose(),
    ]);
  }
}
