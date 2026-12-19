import { detectPiiInText, type PiiMatch } from '../detect-pii';
import type {
  OcrExtractionResult,
  OcrLine,
  OcrWord,
  SensitiveTextRegion,
  VisualBoundingBox,
} from './types';

/**
 * Maps OCR word-level output through AgentKavach's existing `detectPiiInText()`
 * engine (zero duplication!) and resolves matched character spans back to
 * tight union bounding boxes.
 *
 * Security invariants:
 * - Raw OCR text is strictly transient inside this function and NEVER returned.
 * - Handles both single-word PII (email, PAN, UPI, IFSC) and multi-word PII
 *   (spaced credit cards, +91 phones, grouped Aadhaar-shaped IDs).
 */

interface WordSpan {
  word: OcrWord;
  start: number;
  end: number;
}

/**
 * Groups flat OCR words into horizontal lines when the OCR engine did not supply
 * explicit line groupings.
 */
export function groupWordsIntoLines(words: readonly OcrWord[]): OcrLine[] {
  const validWords = words.filter((w) => w.text.trim().length > 0);
  if (validWords.length === 0) return [];

  // Sort roughly top-to-bottom, then left-to-right.
  const sorted = [...validWords].sort((a, b) => {
    const aCenterY = a.box.y + a.box.height / 2;
    const bCenterY = b.box.y + b.box.height / 2;
    const threshold = Math.max(8, Math.min(a.box.height, b.box.height) * 0.55);
    if (Math.abs(aCenterY - bCenterY) > threshold) {
      return aCenterY - bCenterY;
    }
    return a.box.x - b.box.x;
  });

  const lines: OcrLine[] = [];
  for (const word of sorted) {
    const wordCenterY = word.box.y + word.box.height / 2;
    const lastLine = lines[lines.length - 1];
    if (lastLine) {
      const refWord = lastLine.words[0];
      if (refWord) {
        const refCenterY = refWord.box.y + refWord.box.height / 2;
        const threshold = Math.max(8, Math.min(refWord.box.height, word.box.height) * 0.55);
        if (Math.abs(wordCenterY - refCenterY) <= threshold) {
          lastLine.words.push(word);
          continue;
        }
      }
    }
    lines.push({ words: [word], confidence: 0 });
  }

  for (const line of lines) {
    line.words.sort((a, b) => a.box.x - b.box.x);
    const total = line.words.reduce((sum, w) => sum + w.confidence, 0);
    line.confidence = line.words.length > 0 ? total / line.words.length : 0;
  }

  return lines;
}

/**
 * Computes the union bounding box spanning one or more OCR words.
 */
function unionBoxes(words: readonly OcrWord[]): VisualBoundingBox {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const word of words) {
    minX = Math.min(minX, word.box.x);
    minY = Math.min(minY, word.box.y);
    maxX = Math.max(maxX, word.box.x + word.box.width);
    maxY = Math.max(maxY, word.box.y + word.box.height);
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function buildLineSpans(line: OcrLine): { text: string; spans: WordSpan[] } {
  const parts: string[] = [];
  const spans: WordSpan[] = [];
  let cursor = 0;

  for (const word of line.words) {
    const token = word.text.trim();
    if (!token) continue;
    if (parts.length > 0) {
      parts.push(' ');
      cursor += 1;
    }
    const start = cursor;
    parts.push(token);
    cursor += token.length;
    spans.push({ word, start, end: cursor });
  }

  return { text: parts.join(''), spans };
}

function mapMatchToWords(match: PiiMatch, spans: readonly WordSpan[]): OcrWord[] {
  const overlapping: OcrWord[] = [];
  for (const span of spans) {
    if (span.start < match.end && span.end > match.start) {
      overlapping.push(span.word);
    }
  }
  return overlapping;
}

/**
 * Runs AgentKavach's existing `detectPiiInText()` on every OCR line and maps
 * detected matches back to pixel bounding boxes. Returns safe metadata only
 * (zero raw OCR text).
 */
export function mapOcrToSensitiveRegions(
  ocrResult: OcrExtractionResult,
): SensitiveTextRegion[] {
  const lines =
    ocrResult.lines && ocrResult.lines.length > 0
      ? ocrResult.lines
      : groupWordsIntoLines(ocrResult.words);

  const regions: SensitiveTextRegion[] = [];

  for (const line of lines) {
    const { text, spans } = buildLineSpans(line);
    if (!text || spans.length === 0) continue;

    // Reuse existing DOM PII detection engine verbatim.
    const matches = detectPiiInText(text);
    for (const match of matches) {
      const matchedWords = mapMatchToWords(match, spans);
      if (matchedWords.length === 0) continue;

      const avgConfidence =
        matchedWords.reduce((sum, w) => sum + w.confidence, 0) / matchedWords.length;

      regions.push({
        box: unionBoxes(matchedWords),
        type: match.type,
        category: match.category,
        confidence: Math.round(avgConfidence * 100) / 100,
        source: 'ocr',
      });
    }
  }

  return regions;
}
