import { describe, expect, it, vi } from 'vitest';
import {
  applyOpaqueMasks,
  captureVisibleViewport,
  createMediaPipeFaceDetector,
  createTesseractOcrEngine,
  DEFAULT_VISUAL_PRIVACY_CONFIG,
  isLocalAssetPath,
  mapOcrToSensitiveRegions,
  OPAQUE_MASK_RGBA,
  sanitizeScreenshot,
  validateScreenshotInput,
  verifyRedactedPixels,
  type CaptureTabsApi,
  type DecodedRgbaImage,
  type FaceDetectorAdapter,
  type ImageCodecAdapter,
  type OcrEngineAdapter,
  type OcrWord,
} from '../../lib/privacy/visual';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeSolidImage(width: number, height: number, fill = 200): DecodedRgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill;
    data[i + 1] = fill;
    data[i + 2] = fill;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function makeFakeDeps(overrides: {
  faceDetector?: Partial<FaceDetectorAdapter>;
  ocrEngine?: Partial<OcrEngineAdapter>;
  codec?: Partial<ImageCodecAdapter>;
  enabled?: boolean;
} = {}) {
  const faceDispose = vi.fn().mockResolvedValue(undefined);
  const ocrDispose = vi.fn().mockResolvedValue(undefined);

  const faceDetector: FaceDetectorAdapter = {
    version: 'fake-face@1',
    init: vi.fn().mockResolvedValue(undefined),
    detect: vi.fn().mockResolvedValue([
      { box: { x: 10, y: 10, width: 40, height: 40 }, confidence: 0.92 },
    ]),
    dispose: faceDispose,
    ...overrides.faceDetector,
  };

  const ocrEngine: OcrEngineAdapter = {
    version: 'fake-ocr@1',
    init: vi.fn().mockResolvedValue(undefined),
    recognize: vi.fn().mockResolvedValue({
      words: [
        {
          text: 'Contact',
          box: { x: 10, y: 70, width: 50, height: 14 },
          confidence: 96,
        },
        {
          text: 'john@example.com',
          box: { x: 65, y: 70, width: 120, height: 14 },
          confidence: 94,
        },
      ],
      averageConfidence: 95,
    }),
    dispose: ocrDispose,
    ...overrides.ocrEngine,
  };

  const codec: ImageCodecAdapter = {
    decode: vi.fn().mockResolvedValue(makeSolidImage(240, 160)),
    encodePng: vi.fn().mockResolvedValue('data:image/png;base64,REDACTED_PNG_OUT'),
    ...overrides.codec,
  };

  return {
    deps: {
      faceDetector,
      ocrEngine,
      codec,
      config: { enabled: overrides.enabled ?? true },
    },
    faceDispose,
    ocrDispose,
  };
}

describe('visual privacy — feature gate & input validation', () => {
  it('is disabled by default until independently validated', async () => {
    expect(DEFAULT_VISUAL_PRIVACY_CONFIG.enabled).toBe(false);

    const { deps } = makeFakeDeps({ enabled: false });
    const result = await sanitizeScreenshot(TINY_PNG_DATA_URL, deps);
    expect(result.status).toBe('blocked');
    if (result.status === 'blocked') {
      expect(result.code).toBe('FEATURE_DISABLED');
      expect('sanitizedImageDataUrl' in result).toBe(false);
    }
  });

  it('validates screenshot data URLs and rejects SVG/HTML/remote/oversized inputs', () => {
    expect(validateScreenshotInput(TINY_PNG_DATA_URL).valid).toBe(true);
    expect(validateScreenshotInput('data:image/svg+xml;base64,PHN2Zz4=').valid).toBe(false);
    expect(validateScreenshotInput('https://example.com/screen.png').valid).toBe(false);
    expect(validateScreenshotInput('').valid).toBe(false);
    expect(validateScreenshotInput(TINY_PNG_DATA_URL, 4).valid).toBe(false);
  });

  it('blocks remote CDN paths for MediaPipe and Tesseract runtime assets', async () => {
    expect(isLocalAssetPath('/assets/wasm')).toBe(true);
    expect(isLocalAssetPath('chrome-extension://abc/models/face.tflite')).toBe(true);
    expect(isLocalAssetPath('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision')).toBe(false);
    expect(isLocalAssetPath('http://example.com/model.tflite')).toBe(false);
    expect(isLocalAssetPath('//cdn.example.com/worker.js')).toBe(false);

    const faceDetector = createMediaPipeFaceDetector({
      wasmAssetsPath: 'https://cdn.example.com/wasm',
      modelAssetPath: '/models/blaze_face.tflite',
    });
    await expect(faceDetector.init()).rejects.toThrow(/REMOTE_ASSET_BLOCKED/);

    const ocrEngine = createTesseractOcrEngine({
      workerPath: 'https://cdn.example.com/worker.min.js',
      corePath: '/ocr/core',
      langPath: '/ocr/lang',
    });
    await expect(ocrEngine.init()).rejects.toThrow(/REMOTE_ASSET_BLOCKED/);
  });
});

describe('visual privacy — captureVisibleViewport', () => {
  it('refuses capture without explicit userInitiated === true', async () => {
    const res = await captureVisibleViewport({ userInitiated: false });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('USER_ACTION_REQUIRED');
    }
  });

  it('blocks restricted URLs and detects mid-capture tab changes', async () => {
    const restrictedApi: CaptureTabsApi = {
      queryActive: vi.fn().mockResolvedValue({
        id: 1,
        windowId: 10,
        url: 'chrome://settings',
      }),
      captureVisibleTab: vi.fn(),
    };
    const restrictedRes = await captureVisibleViewport({
      userInitiated: true,
      tabsApi: restrictedApi,
    });
    expect(restrictedRes.ok).toBe(false);
    expect(restrictedApi.captureVisibleTab).not.toHaveBeenCalled();

    let calls = 0;
    const raceApi: CaptureTabsApi = {
      queryActive: vi.fn().mockImplementation(async () => {
        calls += 1;
        return calls === 1
          ? { id: 1, windowId: 10, url: 'https://example.com/a' }
          : { id: 2, windowId: 10, url: 'https://other.example/b' };
      }),
      captureVisibleTab: vi.fn().mockResolvedValue(TINY_PNG_DATA_URL),
    };
    const raceRes = await captureVisibleViewport({
      userInitiated: true,
      tabsApi: raceApi,
    });
    expect(raceRes.ok).toBe(false);
    if (!raceRes.ok) {
      expect(raceRes.code).toBe('TAB_VALIDATION_FAILED');
      expect('imageDataUrl' in raceRes).toBe(false);
    }
  });

  it('succeeds when active tab is valid and unchanged before/after capture', async () => {
    const api: CaptureTabsApi = {
      queryActive: vi.fn().mockResolvedValue({
        id: 5,
        windowId: 2,
        url: 'https://example.com/dashboard',
      }),
      captureVisibleTab: vi.fn().mockResolvedValue(TINY_PNG_DATA_URL),
    };

    const res = await captureVisibleViewport({ userInitiated: true, tabsApi: api });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.tabId).toBe(5);
      expect(res.origin).toBe('https://example.com');
    }
  });
});

describe('visual privacy — OCR-to-PII mapping (reuses detectPiiInText)', () => {
  it('maps single-word and multi-word PII accurately without leaking raw OCR text', () => {
    const words: OcrWord[] = [
      // Line 1: email + PAN
      { text: 'Email:', box: { x: 10, y: 10, width: 45, height: 14 }, confidence: 98 },
      { text: 'alice@example.org', box: { x: 60, y: 10, width: 120, height: 14 }, confidence: 95 },
      { text: 'PAN:', box: { x: 200, y: 10, width: 35, height: 14 }, confidence: 97 },
      { text: 'ABCDE1234F', box: { x: 240, y: 10, width: 90, height: 14 }, confidence: 92 },
      // Line 2: multi-word Luhn-valid credit card
      { text: '4532', box: { x: 10, y: 40, width: 36, height: 14 }, confidence: 93 },
      { text: '0151', box: { x: 52, y: 40, width: 36, height: 14 }, confidence: 91 },
      { text: '1283', box: { x: 94, y: 40, width: 36, height: 14 }, confidence: 94 },
      { text: '0366', box: { x: 136, y: 40, width: 36, height: 14 }, confidence: 92 },
      // Line 3: multi-word phone + UPI + non-sensitive text
      { text: '+91', box: { x: 10, y: 70, width: 28, height: 14 }, confidence: 95 },
      { text: '98765', box: { x: 42, y: 70, width: 44, height: 14 }, confidence: 95 },
      { text: '43210', box: { x: 90, y: 70, width: 44, height: 14 }, confidence: 94 },
      { text: 'user@ybl', box: { x: 160, y: 70, width: 65, height: 14 }, confidence: 90 },
      { text: 'Order', box: { x: 250, y: 70, width: 40, height: 14 }, confidence: 99 },
      { text: '#12345', box: { x: 295, y: 70, width: 50, height: 14 }, confidence: 99 },
    ];

    const regions = mapOcrToSensitiveRegions({ words, averageConfidence: 95 });
    const types = regions.map((r) => r.type);
    expect(types).toEqual(['email', 'pan', 'credit_card', 'phone', 'upi']);

    // Multi-word credit card spans from x=10 to x=172
    const cardRegion = regions.find((r) => r.type === 'credit_card');
    expect(cardRegion?.box.x).toBe(10);
    expect(cardRegion?.box.width).toBe(162);

    // Multi-word phone spans from x=10 to x=134
    const phoneRegion = regions.find((r) => r.type === 'phone');
    expect(phoneRegion?.box.x).toBe(10);
    expect(phoneRegion?.box.width).toBe(124);

    // Safe metadata must NEVER contain raw OCR strings.
    const serialized = JSON.stringify(regions);
    for (const secret of ['alice@example.org', 'ABCDE1234F', '4532', '98765', 'user@ybl']) {
      expect(serialized).not.toContain(secret);
    }
  });
});

describe('visual privacy — opaque masking & fail-closed pipeline', () => {
  it('applies solid opaque masks without mutating the original buffer and verifies every pixel', () => {
    const original = makeSolidImage(100, 100, 220);
    const { redactedImage, applied } = applyOpaqueMasks(
      original,
      [
        {
          box: { x: 20, y: 20, width: 30, height: 20 },
          kind: 'face',
          label: 'FACE',
          confidence: 0.9,
        },
      ],
      4,
    );

    // Original buffer untouched.
    expect(original.data[(25 * 100 + 25) * 4]).toBe(220);

    // Masked core pixel is exact OPAQUE_MASK_RGBA.
    const idx = (25 * 100 + 25) * 4;
    expect(redactedImage.data[idx]).toBe(OPAQUE_MASK_RGBA.r);
    expect(redactedImage.data[idx + 1]).toBe(OPAQUE_MASK_RGBA.g);
    expect(redactedImage.data[idx + 2]).toBe(OPAQUE_MASK_RGBA.b);
    expect(redactedImage.data[idx + 3]).toBe(OPAQUE_MASK_RGBA.a);

    expect(verifyRedactedPixels(redactedImage, applied)).toEqual({
      verified: true,
      failedPixelCount: 0,
    });

    // Tamper one masked pixel -> verification MUST fail.
    redactedImage.data[idx] = 255;
    expect(verifyRedactedPixels(redactedImage, applied).verified).toBe(false);
  });

  it('runs end-to-end, returns safe metadata only, and disposes resources', async () => {
    const { deps, faceDispose, ocrDispose } = makeFakeDeps();
    const res = await sanitizeScreenshot(TINY_PNG_DATA_URL, deps);

    expect(res.status).toBe('redacted');
    if (res.status !== 'redacted') return;

    expect(res.verified).toBe(true);
    expect(res.metadata.facesDetected).toBe(1);
    expect(res.metadata.sensitiveTextRegionsDetected).toBe(1);
    expect(res.metadata.regionsRedacted).toBe(2);
    expect(res.metadata.verificationStatus).toBe('verified');
    expect(res.metadata.averageOcrConfidence).toBe(95);
    expect(JSON.stringify(res.metadata)).not.toContain('john@example.com');
    expect(faceDispose).toHaveBeenCalledTimes(1);
    expect(ocrDispose).toHaveBeenCalledTimes(1);
  });

  it('fails closed on every error mode and always cleans up resources', async () => {
    const cases: Array<{ name: string; overrides: Parameters<typeof makeFakeDeps>[0]; code: string }> = [
      {
        name: 'decode failure',
        overrides: { codec: { decode: vi.fn().mockRejectedValue(new Error('bad png')) } },
        code: 'IMAGE_DECODE_FAILED',
      },
      {
        name: 'remote asset blocked',
        overrides: {
          faceDetector: { init: vi.fn().mockRejectedValue(new Error('REMOTE_ASSET_BLOCKED')) },
        },
        code: 'REMOTE_ASSET_BLOCKED',
      },
      {
        name: 'model init failure',
        overrides: {
          ocrEngine: { init: vi.fn().mockRejectedValue(new Error('wasm crash')) },
        },
        code: 'MODEL_INIT_FAILED',
      },
      {
        name: 'face detection failure',
        overrides: {
          faceDetector: { detect: vi.fn().mockRejectedValue(new Error('detect crash')) },
        },
        code: 'FACE_DETECTION_FAILED',
      },
      {
        name: 'OCR failure',
        overrides: {
          ocrEngine: { recognize: vi.fn().mockRejectedValue(new Error('ocr crash')) },
        },
        code: 'OCR_FAILED',
      },
      {
        name: 'invalid bounding box',
        overrides: {
          faceDetector: {
            detect: vi.fn().mockResolvedValue([
              { box: { x: Number.NaN, y: 0, width: 10, height: 10 }, confidence: 0.9 },
            ]),
          },
        },
        code: 'INVALID_BOUNDING_BOX',
      },
      {
        name: 'encode failure',
        overrides: { codec: { encodePng: vi.fn().mockRejectedValue(new Error('encode fail')) } },
        code: 'ENCODE_FAILED',
      },
    ];

    for (const testCase of cases) {
      const { deps, faceDispose, ocrDispose } = makeFakeDeps(testCase.overrides);
      const res = await sanitizeScreenshot(TINY_PNG_DATA_URL, deps);
      expect(res.status, testCase.name).toBe('blocked');
      if (res.status === 'blocked') {
        expect(res.code, testCase.name).toBe(testCase.code);
        expect('sanitizedImageDataUrl' in res, testCase.name).toBe(false);
      }
      expect(faceDispose, `${testCase.name} face cleanup`).toHaveBeenCalledTimes(1);
      expect(ocrDispose, `${testCase.name} ocr cleanup`).toHaveBeenCalledTimes(1);
    }
  });
});
