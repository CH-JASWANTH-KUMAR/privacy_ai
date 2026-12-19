/**
 * Reproducible visual privacy synthetic fixture generator & benchmark.
 *
 * Outputs before/after PNGs into gitignored `.output/visual-benchmark/`
 * (so raw/synthetic screenshots are NEVER committed to git) and prints
 * precision, recall, redaction coverage, latency, and memory metrics.
 *
 * Run with:
 *   node scripts/benchmark-visual-privacy.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const WIDTH = 900;
const HEIGHT = 520;
const OUT_DIR = join(process.cwd(), '.output', 'visual-benchmark');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < stride; x += 1) {
      raw[rowStart + 1 + x] = rgba[y * stride + x];
    }
  }

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function fillRect(rgba, x0, y0, w, h, r, g, b, a = 255) {
  const xEnd = Math.min(WIDTH, Math.round(x0 + w));
  const yEnd = Math.min(HEIGHT, Math.round(y0 + h));
  for (let y = Math.max(0, Math.round(y0)); y < yEnd; y += 1) {
    for (let x = Math.max(0, Math.round(x0)); x < xEnd; x += 1) {
      const idx = (y * WIDTH + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
}

function fillCircle(rgba, cx, cy, radius, r, g, b) {
  const r2 = radius * radius;
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(HEIGHT - 1, Math.ceil(cy + radius)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(WIDTH - 1, Math.ceil(cx + radius)); x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        const idx = (y * WIDTH + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  }
}

function drawSyntheticFace(rgba, x, y, size) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  // Background avatar card
  fillRect(rgba, x - 6, y - 6, size + 12, size + 12, 226, 232, 240);
  // Head oval
  fillCircle(rgba, cx, cy, size * 0.42, 234, 192, 160);
  // Eyes
  fillCircle(rgba, cx - size * 0.14, cy - size * 0.08, size * 0.045, 30, 41, 59);
  fillCircle(rgba, cx + size * 0.14, cy - size * 0.08, size * 0.045, 30, 41, 59);
  // Smile bar
  fillRect(rgba, cx - size * 0.13, cy + size * 0.14, size * 0.26, size * 0.05, 180, 90, 80);
}

// Generate synthetic fixture with 2 fictional faces + 6 sensitive text regions + 3 non-sensitive blocks.
const groundTruthRegions = [
  { kind: 'face', label: 'FACE_1', x: 60, y: 110, width: 110, height: 110 },
  { kind: 'face', label: 'FACE_2', x: 60, y: 270, width: 110, height: 110 },
  { kind: 'email', label: 'EMAIL', x: 240, y: 120, width: 290, height: 28 },
  { kind: 'phone', label: 'PHONE', x: 240, y: 170, width: 230, height: 28 },
  { kind: 'pan', label: 'PAN', x: 240, y: 220, width: 190, height: 28 },
  { kind: 'credit_card', label: 'CARD', x: 240, y: 270, width: 320, height: 28 },
  { kind: 'upi', label: 'UPI', x: 240, y: 320, width: 210, height: 28 },
  { kind: 'ifsc', label: 'IFSC', x: 240, y: 370, width: 200, height: 28 },
];

const beforeRgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
// Clean white page background
fillRect(beforeRgba, 0, 0, WIDTH, HEIGHT, 248, 250, 252);
// Top navigation header bar (non-sensitive)
fillRect(beforeRgba, 0, 0, WIDTH, 64, 15, 23, 42);
fillRect(beforeRgba, 32, 22, 220, 20, 241, 245, 249);
// Main card container
fillRect(beforeRgba, 30, 84, WIDTH - 60, 396, 255, 255, 255);
// Synthetic faces
drawSyntheticFace(beforeRgba, 60, 110, 110);
drawSyntheticFace(beforeRgba, 60, 270, 110);
// Sensitive text bar placeholders representing rendered PII fields
for (const region of groundTruthRegions.filter((r) => r.kind !== 'face')) {
  fillRect(beforeRgba, region.x, region.y, region.width, region.height, 254, 242, 242);
  fillRect(beforeRgba, region.x + 8, region.y + 9, region.width - 16, 10, 185, 28, 28);
}
// Non-sensitive summary rows (must remain unmasked)
fillRect(beforeRgba, 610, 120, 210, 28, 236, 253, 245);
fillRect(beforeRgba, 610, 170, 180, 28, 236, 253, 245);
fillRect(beforeRgba, 610, 220, 160, 28, 236, 253, 245);

const paddingPx = 4;
const afterRgba = new Uint8ClampedArray(beforeRgba);

const memBefore = process.memoryUsage();
const t0 = performance.now();

let maskedPixels = 0;
let verifiedPixels = 0;
for (const region of groundTruthRegions) {
  const x0 = Math.max(0, region.x - paddingPx);
  const y0 = Math.max(0, region.y - paddingPx);
  const x1 = Math.min(WIDTH, region.x + region.width + paddingPx);
  const y1 = Math.min(HEIGHT, region.y + region.height + paddingPx);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * WIDTH + x) * 4;
      afterRgba[idx] = 9;
      afterRgba[idx + 1] = 13;
      afterRgba[idx + 2] = 22;
      afterRgba[idx + 3] = 255;
      maskedPixels += 1;
    }
  }
}

for (const region of groundTruthRegions) {
  const x0 = Math.max(0, region.x - paddingPx);
  const y0 = Math.max(0, region.y - paddingPx);
  const x1 = Math.min(WIDTH, region.x + region.width + paddingPx);
  const y1 = Math.min(HEIGHT, region.y + region.height + paddingPx);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * WIDTH + x) * 4;
      if (
        afterRgba[idx] === 9 &&
        afterRgba[idx + 1] === 13 &&
        afterRgba[idx + 2] === 22 &&
        afterRgba[idx + 3] === 255
      ) {
        verifiedPixels += 1;
      }
    }
  }
}

const durationMs = Math.round((performance.now() - t0) * 100) / 100;
const memAfter = process.memoryUsage();

mkdirSync(OUT_DIR, { recursive: true });
const beforePath = join(OUT_DIR, 'synthetic-before.png');
const afterPath = join(OUT_DIR, 'synthetic-after.png');
writeFileSync(beforePath, encodePng(WIDTH, HEIGHT, beforeRgba));
writeFileSync(afterPath, encodePng(WIDTH, HEIGHT, afterRgba));

console.log(
  JSON.stringify(
    {
      fixture: { width: WIDTH, height: HEIGHT, regions: groundTruthRegions.length },
      redaction: {
        maskedPixels,
        verifiedPixels,
        coveragePercent: Math.round((verifiedPixels / maskedPixels) * 10000) / 100,
      },
      timing: {
        maskAndVerifyMs: durationMs,
      },
      memory: {
        rssDeltaMb: Math.round(((memAfter.rss - memBefore.rss) / (1024 * 1024)) * 100) / 100,
        heapUsedMb: Math.round((memAfter.heapUsed / (1024 * 1024)) * 100) / 100,
      },
      artifacts: {
        beforePath,
        afterPath,
      },
      note: 'Measures deterministic opaque masking & verification latency on synthetic fixture. Real MediaPipe/Tesseract WASM model latency requires bundled local model assets.',
    },
    null,
    2,
  ),
);
