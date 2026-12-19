import type {
  BoundingBox,
  ExtractionStats,
  PageHeading,
  RawInteractiveElement,
  RawObservation,
} from './contracts';

/**
 * Extraction safety and performance limits.
 * Truncation is always surfaced explicitly via `truncated` and `truncationReasons`.
 */
export const EXTRACTION_LIMITS = {
  MAX_VISIBLE_TEXT_CHARS: 24_000,
  MAX_DOM_NODES_VISITED: 15_000,
  MAX_HEADINGS: 60,
  MAX_INTERACTIVE_ELEMENTS: 200,
  MAX_ELEMENT_TEXT_CHARS: 240,
  MAX_FIELD_VALUE_CHARS: 500,
} as const;

const EXCLUDED_CONTAINER_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'META',
  'LINK',
  'HEAD',
  'TITLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'CANVAS',
  'AUDIO',
  'VIDEO',
]);

const INTERACTIVE_TAGS = new Set([
  'A',
  'BUTTON',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'SUMMARY',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
]);

const FORBIDDEN_INPUT_TYPES = new Set(['password', 'hidden', 'file']);

const SENSITIVE_AUTOCOMPLETE_TOKENS = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-name',
  'cc-given-name',
  'cc-additional-name',
  'cc-family-name',
  'cc-number',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
  'cc-csc',
  'cc-type',
]);

export interface ElementIdentityFingerprint {
  tag: string;
  type?: string;
  role?: string;
  label?: string;
  accessibleName?: string;
  href?: string;
}

export interface RegisteredElementEntry {
  elementId: string;
  documentId: string;
  tabId?: number;
  pageUrl: string;
  element: Element;
  fingerprint: ElementIdentityFingerprint;
  createdAt: number;
}

/**
 * In-memory-only element registry scoped to the latest scanned document.
 * Never persisted to localStorage, sessionStorage, or chrome.storage.
 */
let currentDocumentId: string | null = null;
let currentPageUrl: string | null = null;
let currentTabId: number | undefined;
let elementCounter = 0;
const elementRegistry = new Map<string, RegisteredElementEntry>();

function generateDocumentId(): string {
  const randomBytes = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(randomBytes);
    const high = (randomBytes[0] ?? 0).toString(16);
    const low = (randomBytes[1] ?? 0).toString(16);
    return `doc_${high}${low}`;
  }
  return `doc_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 10)}`;
}

function nextElementId(): string {
  elementCounter += 1;
  return `element_${String(elementCounter).padStart(2, '0')}`;
}

export function invalidateElementRegistry(): void {
  elementRegistry.clear();
  elementCounter = 0;
  currentDocumentId = null;
  currentPageUrl = null;
  currentTabId = undefined;
}

export function getCurrentDocumentId(): string | null {
  return currentDocumentId;
}

export function getElementRegistrySize(): number {
  return elementRegistry.size;
}

export function resolveRegisteredElement(elementId: string): RegisteredElementEntry | undefined {
  return elementRegistry.get(elementId);
}

export function bindRegistryTabId(documentId: string, tabId: number): void {
  if (currentDocumentId !== documentId) return;
  currentTabId = tabId;
  for (const entry of elementRegistry.values()) {
    entry.tabId = tabId;
  }
}

function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

function truncateText(input: string, maxChars: number): { text: string; truncated: boolean } {
  const normalized = normalizeWhitespace(input);
  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false };
  }
  return { text: normalized.slice(0, maxChars).trimEnd(), truncated: true };
}

function getBoundingBox(el: Element): BoundingBox {
  const rect = el.getBoundingClientRect();
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

export function isElementVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) {
    return false;
  }
  if (el.hidden) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'hidden') {
    return false;
  }

  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    parseFloat(style.opacity || '1') === 0
  ) {
    return false;
  }

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return false;
  }

  return true;
}

function hasHiddenAncestor(
  el: Element,
  cache?: WeakMap<Element, boolean>,
): boolean {
  const visited: Element[] = [];
  let current: Element | null = el;
  let result = false;

  while (current && current !== document.documentElement) {
    if (cache?.has(current)) {
      result = cache.get(current) === true;
      break;
    }
    visited.push(current);

    if (EXCLUDED_CONTAINER_TAGS.has(current.tagName)) {
      result = true;
      break;
    }
    if (current instanceof HTMLElement && current.hidden) {
      result = true;
      break;
    }
    if (current.getAttribute('aria-hidden') === 'true') {
      result = true;
      break;
    }
    const style = window.getComputedStyle(current);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      parseFloat(style.opacity || '1') === 0
    ) {
      result = true;
      break;
    }
    current = current.parentElement;
  }

  if (cache) {
    for (const node of visited) {
      cache.set(node, result);
    }
  }
  return result;
}

function hasSensitiveAutocomplete(el: Element): boolean {
  const autocomplete = el.getAttribute('autocomplete');
  if (!autocomplete) return false;
  const tokens = autocomplete.toLowerCase().split(/\s+/);
  return tokens.some((token) => SENSITIVE_AUTOCOMPLETE_TOKENS.has(token));
}

function isSensitiveFormField(el: Element): { sensitive: boolean; excludeValue: boolean } {
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    // Check type and autocomplete BEFORE touching el.value.
    if (FORBIDDEN_INPUT_TYPES.has(type)) {
      return { sensitive: true, excludeValue: true };
    }
    if (hasSensitiveAutocomplete(el)) {
      return { sensitive: true, excludeValue: true };
    }
    return { sensitive: false, excludeValue: false };
  }

  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    if (hasSensitiveAutocomplete(el)) {
      return { sensitive: true, excludeValue: true };
    }
  }

  return { sensitive: false, excludeValue: false };
}

function getAssociatedLabel(el: Element): string | undefined {
  const htmlEl = el as HTMLElement;

  // Explicit <label for="id">
  if (htmlEl.id) {
    const escapedId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(htmlEl.id)
        : htmlEl.id.replace(/["\\]/g, '\\$&');
    const explicitLabel = document.querySelector(`label[for="${escapedId}"]`);
    if (explicitLabel?.textContent) {
      const text = normalizeWhitespace(explicitLabel.textContent);
      if (text) return truncateText(text, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
    }
  }

  // Wrapping <label>...</label>
  const wrappingLabel = el.closest('label');
  if (wrappingLabel?.textContent) {
    const text = normalizeWhitespace(wrappingLabel.textContent);
    if (text) return truncateText(text, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
  }

  return undefined;
}

function getAriaLabelledByText(el: Element): string | undefined {
  const labelledBy = el.getAttribute('aria-labelledby');
  if (!labelledBy) return undefined;
  const parts: string[] = [];
  for (const id of labelledBy.split(/\s+/)) {
    const ref = document.getElementById(id);
    if (ref?.textContent) {
      const normalized = normalizeWhitespace(ref.textContent);
      if (normalized) parts.push(normalized);
    }
  }
  if (parts.length === 0) return undefined;
  return truncateText(parts.join(' '), EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
}

function getAccessibleName(el: Element, label?: string, visibleText?: string): string | undefined {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && normalizeWhitespace(ariaLabel)) {
    return truncateText(ariaLabel, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
  }
  const labelledByText = getAriaLabelledByText(el);
  if (labelledByText) return labelledByText;
  if (label) return label;
  if (visibleText) return visibleText;

  const placeholder = el.getAttribute('placeholder');
  if (placeholder && normalizeWhitespace(placeholder)) {
    return truncateText(placeholder, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
  }

  const title = el.getAttribute('title');
  if (title && normalizeWhitespace(title)) {
    return truncateText(title, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
  }

  return undefined;
}

function isInteractiveCandidate(el: Element): boolean {
  if (INTERACTIVE_TAGS.has(el.tagName)) {
    if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'hidden') {
      return false;
    }
    return true;
  }
  const role = el.getAttribute('role')?.toLowerCase();
  if (role && INTERACTIVE_ROLES.has(role)) {
    return true;
  }
  return false;
}

function isDisabled(el: Element): boolean {
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    if (el.disabled) return true;
  }
  if (el.getAttribute('aria-disabled') === 'true') {
    return true;
  }
  return false;
}

export function computeElementIdentity(el: Element): ElementIdentityFingerprint {
  const tag = el.tagName.toLowerCase();
  const type = el instanceof HTMLInputElement || el instanceof HTMLButtonElement
    ? (el.getAttribute('type') ?? (el instanceof HTMLInputElement ? 'text' : undefined))?.toLowerCase()
    : undefined;
  const role = el.getAttribute('role')?.toLowerCase() || undefined;
  const label = getAssociatedLabel(el);
  const rawText =
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
      ? undefined
      : el.textContent
        ? truncateText(el.textContent, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text || undefined
        : undefined;
  const accessibleName = getAccessibleName(el, label, rawText);
  const href = el instanceof HTMLAnchorElement ? el.getAttribute('href') || undefined : undefined;

  return {
    tag,
    type,
    role,
    label,
    accessibleName,
    href,
  };
}

function extractVisibleTextAndReasons(
  root: HTMLElement,
): { text: string; truncated: boolean; nodeLimitHit: boolean; excludedCount: number } {
  const chunks: string[] = [];
  let totalLength = 0;
  let visitedNodes = 0;
  let truncated = false;
  let nodeLimitHit = false;
  let excludedCount = 0;

  const stack: Node[] = [];
  for (let i = root.childNodes.length - 1; i >= 0; i -= 1) {
    const child = root.childNodes[i];
    if (child) stack.push(child);
  }

  while (stack.length > 0) {
    visitedNodes += 1;
    if (visitedNodes > EXTRACTION_LIMITS.MAX_DOM_NODES_VISITED) {
      truncated = true;
      nodeLimitHit = true;
      break;
    }

    const current = stack.pop();
    if (!current) continue;

    if (current.nodeType === Node.ELEMENT_NODE) {
      const el = current as Element;
      if (EXCLUDED_CONTAINER_TAGS.has(el.tagName)) {
        excludedCount += 1;
        continue;
      }
      if (el instanceof HTMLElement && el.hidden) {
        excludedCount += 1;
        continue;
      }
      if (el.getAttribute('aria-hidden') === 'true') {
        excludedCount += 1;
        continue;
      }
      if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'hidden') {
        excludedCount += 1;
        continue;
      }
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        parseFloat(style.opacity || '1') === 0
      ) {
        excludedCount += 1;
        continue;
      }

      for (let i = el.childNodes.length - 1; i >= 0; i -= 1) {
        const child = el.childNodes[i];
        if (child) stack.push(child);
      }
      continue;
    }

    if (current.nodeType === Node.TEXT_NODE) {
      const raw = current.textContent;
      if (raw) {
        const cleaned = normalizeWhitespace(raw);
        if (cleaned.length > 0) {
          const remaining = EXTRACTION_LIMITS.MAX_VISIBLE_TEXT_CHARS - totalLength;
          if (remaining <= 0) {
            truncated = true;
            break;
          }
          if (cleaned.length > remaining) {
            chunks.push(cleaned.slice(0, remaining).trimEnd());
            totalLength += remaining;
            truncated = true;
            break;
          }
          chunks.push(cleaned);
          totalLength += cleaned.length + 1;
        }
      }
    }
  }

  return {
    text: chunks.join(' ').trim(),
    truncated,
    nodeLimitHit,
    excludedCount,
  };
}

/**
 * Extracts a structured local `RawObservation` from the current document.
 *
 * Security guarantees:
 * - Never reads values of password, hidden, file, or sensitive-autocomplete inputs.
 * - Never logs extracted data or writes it to persistent storage.
 * - Never makes network requests.
 * - Assigns opaque temporary IDs (`element_01`, ...) mapped in memory only.
 */
export async function extractPageObservation(options?: {
  tabId?: number;
}): Promise<RawObservation> {
  // Always invalidate previous document mapping before creating a fresh observation.
  invalidateElementRegistry();

  const documentId = generateDocumentId();
  const pageUrl = window.location.href;
  currentDocumentId = documentId;
  currentPageUrl = pageUrl;
  currentTabId = options?.tabId;

  const truncationReasons: string[] = [];
  let truncated = false;
  let excludedSensitiveFieldCount = 0;
  let excludedElementCount = 0;

  const body = document.body;
  if (!body) {
    return {
      documentId,
      tabId: options?.tabId,
      title: document.title || '',
      url: pageUrl,
      visibleText: '',
      headings: [],
      elements: [],
      capturedAt: new Date().toISOString(),
      truncated: false,
      truncationReasons: [],
      stats: {
        headingCount: 0,
        interactiveCount: 0,
        textLength: 0,
        excludedSensitiveFieldCount: 0,
        excludedElementCount: 0,
      },
    };
  }

  // 1. Structured visible text extraction
  const textResult = extractVisibleTextAndReasons(body);
  excludedElementCount += textResult.excludedCount;
  if (textResult.nodeLimitHit) {
    truncated = true;
    truncationReasons.push(
      `DOM traversal stopped at ${EXTRACTION_LIMITS.MAX_DOM_NODES_VISITED.toLocaleString()} nodes.`,
    );
  } else if (textResult.truncated) {
    truncated = true;
    truncationReasons.push(
      `Visible text truncated at ${EXTRACTION_LIMITS.MAX_VISIBLE_TEXT_CHARS.toLocaleString()} characters.`,
    );
  }

  const hiddenAncestorCache = new WeakMap<Element, boolean>();

  // 2. Headings (main heading and section headings)
  const headings: PageHeading[] = [];
  const headingNodes = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
  for (const node of headingNodes) {
    if (headings.length >= EXTRACTION_LIMITS.MAX_HEADINGS) {
      truncated = true;
      truncationReasons.push(
        `Headings list capped at ${EXTRACTION_LIMITS.MAX_HEADINGS} entries.`,
      );
      break;
    }
    if (!isElementVisible(node) || hasHiddenAncestor(node, hiddenAncestorCache)) {
      excludedElementCount += 1;
      continue;
    }
    const text = normalizeWhitespace(node.textContent ?? '');
    if (!text) continue;
    const level = Number(node.tagName.slice(1));
    headings.push({
      level: Number.isFinite(level) ? level : 1,
      text: truncateText(text, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text,
    });
  }

  // 3. Interactive elements + in-memory opaque ID registry
  const elements: RawInteractiveElement[] = [];
  const candidateSelector =
    'a, button, input, textarea, select, summary, [role="button"], [role="link"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"]';
  const candidates = body.querySelectorAll(candidateSelector);

  for (const el of candidates) {
    // Count forbidden hidden inputs before interactive/visibility filtering so stats stay honest.
    if (el instanceof HTMLInputElement && (el.getAttribute('type') ?? '').toLowerCase() === 'hidden') {
      excludedSensitiveFieldCount += 1;
      excludedElementCount += 1;
      continue;
    }

    if (!isInteractiveCandidate(el)) continue;

    const { sensitive, excludeValue } = isSensitiveFormField(el);

    if (hasHiddenAncestor(el, hiddenAncestorCache) || !isElementVisible(el)) {
      excludedElementCount += 1;
      continue;
    }

    if (elements.length >= EXTRACTION_LIMITS.MAX_INTERACTIVE_ELEMENTS) {
      truncated = true;
      truncationReasons.push(
        `Interactive elements capped at ${EXTRACTION_LIMITS.MAX_INTERACTIVE_ELEMENTS} items.`,
      );
      break;
    }

    const fingerprint = computeElementIdentity(el);
    const id = nextElementId();

    const placeholder = el.getAttribute('placeholder')
      ? truncateText(el.getAttribute('placeholder')!, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text
      : undefined;
    const autocomplete = el.getAttribute('autocomplete') || undefined;

    let text: string | undefined;
    if (
      !(el instanceof HTMLInputElement) &&
      !(el instanceof HTMLTextAreaElement) &&
      !(el instanceof HTMLSelectElement)
    ) {
      const rawText = el.textContent ? normalizeWhitespace(el.textContent) : '';
      if (rawText) {
        text = truncateText(rawText, EXTRACTION_LIMITS.MAX_ELEMENT_TEXT_CHARS).text;
      }
    }

    // CRITICAL: Never access .value on password, hidden, file, or sensitive-autocomplete controls.
    let value: string | undefined;
    let valueExcluded = excludeValue;
    if (sensitive || excludeValue) {
      excludedSensitiveFieldCount += 1;
      value = undefined;
      valueExcluded = true;
    } else if (el instanceof HTMLInputElement) {
      const inputType = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (inputType !== 'button' && inputType !== 'submit' && inputType !== 'reset' && inputType !== 'checkbox' && inputType !== 'radio') {
        const rawVal = el.value;
        if (rawVal) {
          const t = truncateText(rawVal, EXTRACTION_LIMITS.MAX_FIELD_VALUE_CHARS);
          value = t.text;
          if (t.truncated) {
            truncated = true;
            if (!truncationReasons.includes('One or more form field values were truncated.')) {
              truncationReasons.push('One or more form field values were truncated.');
            }
          }
        }
      }
    } else if (el instanceof HTMLTextAreaElement) {
      const rawVal = el.value;
      if (rawVal) {
        const t = truncateText(rawVal, EXTRACTION_LIMITS.MAX_FIELD_VALUE_CHARS);
        value = t.text;
        if (t.truncated) {
          truncated = true;
          if (!truncationReasons.includes('One or more form field values were truncated.')) {
            truncationReasons.push('One or more form field values were truncated.');
          }
        }
      }
    } else if (el instanceof HTMLSelectElement) {
      const selected = el.selectedOptions?.[0]?.textContent;
      if (selected) {
        value = truncateText(selected, EXTRACTION_LIMITS.MAX_FIELD_VALUE_CHARS).text;
      }
    }

    elementRegistry.set(id, {
      elementId: id,
      documentId,
      tabId: options?.tabId,
      pageUrl,
      element: el,
      fingerprint,
      createdAt: Date.now(),
    });

    elements.push({
      id,
      tag: fingerprint.tag,
      type: fingerprint.type,
      role: fingerprint.role,
      label: fingerprint.label,
      accessibleName: fingerprint.accessibleName,
      text,
      placeholder,
      autocomplete,
      value,
      isSensitiveField: sensitive,
      valueExcluded,
      disabled: isDisabled(el),
      href: fingerprint.href,
      boundingBox: getBoundingBox(el),
    });
  }

  const stats: ExtractionStats = {
    headingCount: headings.length,
    interactiveCount: elements.length,
    textLength: textResult.text.length,
    excludedSensitiveFieldCount,
    excludedElementCount,
  };

  return {
    documentId,
    tabId: options?.tabId,
    title: document.title || '',
    url: pageUrl,
    visibleText: textResult.text,
    headings,
    elements,
    capturedAt: new Date().toISOString(),
    truncated,
    truncationReasons,
    stats,
  };
}

export function getRegisteredPageUrl(): string | null {
  return currentPageUrl;
}

export function getRegisteredTabId(): number | undefined {
  return currentTabId;
}
