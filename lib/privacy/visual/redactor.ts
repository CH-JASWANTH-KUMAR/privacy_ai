import type {
  DecodedRgbaImage,
  ImageCodecAdapter,
  RedactionRegion,
  VisualBoundingBox,
} from './types';

/**
 * Opaque pixel redaction and post-redaction verification for AgentKavach.
 *
 * Security invariants:
 * - Uses solid opaque masks (`#090D16` fill) — NEVER blur alone.
 * - Operates on a copy of the RGBA buffer so original pixels are not mutated.
 * - Validates every bounding box strictly before painting.
 * - Verifies every redacted core pixel after painting; fails closed if any
 *   masked pixel does not match the exact opaque mask RGBA values.
 */

/** Opaque dark slate-black mask color (RGBA: #090D16FF). */
export const OPAQUE_MASK_RGBA = {
  r: 9,
  g: 13,
  b: 22,
  a: 255,
} as const;

export interface ClampedBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Validates that a bounding box contains finite positive coordinates and
 * overlaps the target image bounds.
 */
export function isValidBoundingBox(
  box: unknown,
  imageWidth: number,
  imageHeight: number,
): box is VisualBoundingBox {
  if (typeof box !== 'object' || box === null || Array.isArray(box)) {
    return false;
  }
  const b = box as Record<string, unknown>;
  if (
    typeof b.x !== 'number' ||
    typeof b.y !== 'number' ||
    typeof b.width !== 'number' ||
    typeof b.height !== 'number'
  ) {
    return false;
  }
  if (
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y) ||
    !Number.isFinite(b.width) ||
    !Number.isFinite(b.height)
  ) {
    return false;
  }
  if (b.width <= 0 || b.height <= 0) {
    return false;
  }
  if (b.x >= imageWidth || b.y >= imageHeight) {
    return false;
  }
  if (b.x + b.width <= 0 || b.y + b.height <= 0) {
    return false;
  }
  return true;
}

/**
 * Expands a bounding box by `paddingPx` and clamps cleanly to image dimensions.
 */
export function clampAndPadBox(
  box: VisualBoundingBox,
  imageWidth: number,
  imageHeight: number,
  paddingPx: number,
): ClampedBox {
  const pad = Math.max(0, Math.round(paddingPx));
  const x0 = Math.max(0, Math.floor(box.x) - pad);
  const y0 = Math.max(0, Math.floor(box.y) - pad);
  const x1 = Math.min(imageWidth, Math.ceil(box.x + box.width) + pad);
  const y1 = Math.min(imageHeight, Math.ceil(box.y + box.height) + pad);
  return { x0, y0, x1, y1 };
}

export interface AppliedRedaction {
  region: RedactionRegion;
  clamped: ClampedBox;
}

/**
 * Applies solid opaque masks to every region on a fresh copy of `image.data`.
 * Throws if the pixel buffer is invalid or any bounding box is invalid.
 */
export function applyOpaqueMasks(
  image: DecodedRgbaImage,
  regions: readonly RedactionRegion[],
  paddingPx: number,
): { redactedImage: DecodedRgbaImage; applied: AppliedRedaction[] } {
  const expectedLength = image.width * image.height * 4;
  if (
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width <= 0 ||
    image.height <= 0 ||
    image.data.length !== expectedLength
  ) {
    throw new Error('INVALID_IMAGE_BUFFER');
  }

  const output = new Uint8ClampedArray(image.data);
  const applied: AppliedRedaction[] = [];

  for (const region of regions) {
    if (!isValidBoundingBox(region.box, image.width, image.height)) {
      throw new Error('INVALID_BOUNDING_BOX');
    }

    const clamped = clampAndPadBox(region.box, image.width, image.height, paddingPx);
    if (clamped.x1 <= clamped.x0 || clamped.y1 <= clamped.y0) {
      throw new Error('INVALID_BOUNDING_BOX');
    }

    for (let y = clamped.y0; y < clamped.y1; y += 1) {
      let offset = (y * image.width + clamped.x0) * 4;
      for (let x = clamped.x0; x < clamped.x1; x += 1) {
        output[offset] = OPAQUE_MASK_RGBA.r;
        output[offset + 1] = OPAQUE_MASK_RGBA.g;
        output[offset + 2] = OPAQUE_MASK_RGBA.b;
        output[offset + 3] = OPAQUE_MASK_RGBA.a;
        offset += 4;
      }
    }

    applied.push({ region, clamped });
  }

  return {
    redactedImage: {
      width: image.width,
      height: image.height,
      data: output,
    },
    applied,
  };
}

/**
 * Verifies every pixel inside every applied opaque mask matches `OPAQUE_MASK_RGBA`
 * exactly. Any mismatch causes fail-closed blocking.
 */
export function verifyRedactedPixels(
  redactedImage: DecodedRgbaImage,
  applied: readonly AppliedRedaction[],
): { verified: boolean; failedPixelCount: number } {
  const expectedLength = redactedImage.width * redactedImage.height * 4;
  if (redactedImage.data.length !== expectedLength) {
    return { verified: false, failedPixelCount: -1 };
  }

  let failedPixelCount = 0;

  for (const entry of applied) {
    const { x0, y0, x1, y1 } = entry.clamped;
    if (
      x0 < 0 ||
      y0 < 0 ||
      x1 > redactedImage.width ||
      y1 > redactedImage.height ||
      x1 <= x0 ||
      y1 <= y0
    ) {
      return { verified: false, failedPixelCount: -1 };
    }

    for (let y = y0; y < y1; y += 1) {
      let offset = (y * redactedImage.width + x0) * 4;
      for (let x = x0; x < x1; x += 1) {
        const r = redactedImage.data[offset];
        const g = redactedImage.data[offset + 1];
        const b = redactedImage.data[offset + 2];
        const a = redactedImage.data[offset + 3];
        if (
          r !== OPAQUE_MASK_RGBA.r ||
          g !== OPAQUE_MASK_RGBA.g ||
          b !== OPAQUE_MASK_RGBA.b ||
          a !== OPAQUE_MASK_RGBA.a
        ) {
          failedPixelCount += 1;
        }
        offset += 4;
      }
    }
  }

  return {
    verified: failedPixelCount === 0,
    failedPixelCount,
  };
}

/**
 * Browser canvas-based `ImageCodecAdapter` using standard Web APIs (HTMLCanvasElement
 * or OffscreenCanvas). Zero Node.js dependencies.
 */
export function createBrowserCanvasCodec(): ImageCodecAdapter {
  return {
    async decode(dataUrl: string): Promise<DecodedRgbaImage> {
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        throw new Error('Browser Canvas APIs unavailable.');
      }
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode screenshot image.'));
        el.src = dataUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('2D canvas context unavailable.');
      }
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return {
        width: imageData.width,
        height: imageData.height,
        data: new Uint8ClampedArray(imageData.data),
      };
    },

    async encodePng(image: DecodedRgbaImage): Promise<string> {
      if (typeof document === 'undefined') {
        throw new Error('Browser Canvas APIs unavailable.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('2D canvas context unavailable.');
      }
      const clampedCopy = new Uint8ClampedArray(image.data.length);
      clampedCopy.set(image.data);
      const imageData = new ImageData(clampedCopy, image.width, image.height);
      ctx.putImageData(imageData, 0, 0);
      return canvas.toDataURL('image/png');
    },
  };
}
