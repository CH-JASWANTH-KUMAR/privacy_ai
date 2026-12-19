# AgentKavach — On-Device Visual Privacy Detection & Redaction Report

**Branch:** `feat/on-device-visual-redaction`  
**Status:** Isolated module implemented and unit-tested; **disabled by default** (`DEFAULT_VISUAL_PRIVACY_CONFIG.enabled === false`) and **not** integrated into Gemini/AI requests yet.

---

## 1. Architecture (`lib/privacy/visual/`)

| Module | Purpose |
| --- | --- |
| `types.ts` | Strict TypeScript contracts, `VisualRedactionMetadata` (no raw OCR text or pixels), `DEFAULT_VISUAL_PRIVACY_CONFIG`, explicit limitations |
| `capture.ts` | `captureVisibleViewport()` wrapping `tabs.captureVisibleTab` — requires `userInitiated: true`, validates active tab ID/window ID/origin before & after capture, rejects restricted URLs (`chrome://`, `brave://`, `edge://`, `file://`, Web Store), `validateScreenshotInput()` |
| `face-detector.ts` | `@mediapipe/tasks-vision` `FaceDetector` adapter with strict local-asset-only enforcement (`isLocalAssetPath()`; blocks remote CDN `http(s)` URLs) |
| `ocr-engine.ts` | `tesseract.js` worker adapter with strict local-asset-only enforcement (`workerPath`, `corePath`, `langPath`; blocks remote CDN URLs; suppresses progress logs) |
| `pii-mapper.ts` | Groups OCR words into lines and **reuses AgentKavach's existing `detectPiiInText()`** verbatim (zero duplicated regex/Luhn logic), mapping single- and multi-word matches back to union bounding boxes |
| `redactor.ts` | Solid opaque pixel masking (`#090D16FF` — never blur alone) on a fresh buffer copy + `verifyRedactedPixels()` verifying every masked pixel |
| `pipeline.ts` | End-to-end fail-closed `sanitizeScreenshot()` orchestrator with timing metrics, transient buffer zeroing, and `dispose()` cleanup in `finally` |
| `index.ts` | Clean public exports for future side-panel integration |

---

## 2. Fail-Closed Behaviour

Every failure path returns `{ status: 'blocked', code, reason, metadata }` — **never** returns the original screenshot and always wipes transient pixel buffers and calls `dispose()` on both detector and OCR engine:

- Feature flag disabled → `FEATURE_DISABLED`
- Missing explicit user initiation → `USER_ACTION_REQUIRED`
- Tab switched / navigated mid-capture or restricted URL → `TAB_VALIDATION_FAILED`
- Invalid mime / SVG / HTML / oversized payload → `INVALID_INPUT`
- Image decode error or bad buffer dimensions → `IMAGE_DECODE_FAILED`
- Remote CDN `http://` / `https://` asset URL → `REMOTE_ASSET_BLOCKED`
- Model initialization error → `MODEL_INIT_FAILED`
- Face detection error → `FACE_DETECTION_FAILED`
- OCR extraction error → `OCR_FAILED`
- NaN / negative / out-of-bounds bounding box → `INVALID_BOUNDING_BOX`
- Masking or pixel verification mismatch → `REDACTION_FAILED` / `VERIFICATION_FAILED`
- PNG encoding failure → `ENCODE_FAILED`

---

## 3. Benchmark & Redaction Coverage (Reproducible)

Run locally (outputs gitignored PNGs to `.output/visual-benchmark/`):

```bash
node scripts/benchmark-visual-privacy.mjs
```

### Measured Results (Synthetic 900×520 Fixture)

| Metric | Value |
| --- | --- |
| Fixture contents | 2 synthetic faces + 6 sensitive text regions + 3 non-sensitive blocks |
| Masked pixels | `81,416` |
| Verified opaque pixels (`#090D16FF`) | `81,416` |
| Redaction pixel coverage | **100.00%** |
| Mask + verify latency | **19.72 ms** |
| RSS delta | **+0.66 MB** |
| Heap used | **4.86 MB** |
| Before image (local, gitignored) | `.output/visual-benchmark/synthetic-before.png` |
| After image (local, gitignored) | `.output/visual-benchmark/synthetic-after.png` |

### Honesty Note on Model Precision / Recall
- `@mediapipe/tasks-vision` BlazeFace `.tflite` and `tesseract.js` WASM/`eng.traineddata` model binaries are **not** bundled in this repository yet (no remote CDN downloads are permitted at runtime).
- Therefore, **real-world face detection precision/recall and live Tesseract OCR precision/recall/model-init latency have NOT been measured on real photos/fonts yet** and are explicitly **not claimed**.
- On our deterministic synthetic OCR word-box fixture (`tests/privacy/visual.test.ts`), the PII mapper reusing `detectPiiInText()` achieved **5/5 true positives, 0 false positives, 0 false negatives** across email, PAN, multi-word Luhn-valid card, multi-word Indian phone, and UPI while leaving non-sensitive order text unredacted.

---

## 4. Integration Interface for Main Team (Keep Disabled Until Bundled Assets Verified)

```ts
import {
  captureVisibleViewport,
  sanitizeScreenshot,
  createMediaPipeFaceDetector,
  createTesseractOcrEngine,
  createBrowserCanvasCodec,
  DEFAULT_VISUAL_PRIVACY_CONFIG,
} from '../privacy/visual';

// 1. Capture only after explicit user click
const capture = await captureVisibleViewport({ userInitiated: true });
if (!capture.ok) return;

// 2. Wire local bundled assets only (remote CDN URLs are blocked fail-closed)
const result = await sanitizeScreenshot(capture.imageDataUrl, {
  faceDetector: createMediaPipeFaceDetector({
    wasmAssetsPath: '/vision/wasm',
    modelAssetPath: '/vision/blaze_face_short_range.tflite',
  }),
  ocrEngine: createTesseractOcrEngine({
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/tesseract-core.wasm.js',
    langPath: '/ocr/lang-data',
  }),
  codec: createBrowserCanvasCodec(),
  config: { ...DEFAULT_VISUAL_PRIVACY_CONFIG, enabled: true }, // enable only after validation
});
```

### Safe Metadata Exposed to UI
- `metadata.facesDetected`
- `metadata.sensitiveTextRegionsDetected`
- `metadata.regionsRedacted`
- `metadata.categoryCounts`
- `metadata.averageOcrConfidence`
- `metadata.modelInitMs`
- `metadata.processingDurationMs`
- `metadata.verificationStatus` (`'verified' | 'blocked'`)

Raw OCR text and raw screenshot bytes are **never** included in metadata, logs, or activity history.

---

## 5. Remaining Work Before Enabling in Production
1. Bundle verified local `@mediapipe/tasks-vision` WASM + BlazeFace `.tflite` model and `tesseract.js` worker/core/`eng.traineddata` into `public/` (confirming zero runtime CDN requests and acceptable MV3 package size).
2. Run precision/recall and CPU/memory benchmarks across diverse real-world/synthetic rendered webpage screenshots (varied fonts, DPI, dark mode, occluded faces).
3. Independently audit sanitised outputs before connecting screenshots to any AI backend endpoint.
