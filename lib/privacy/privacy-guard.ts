import type {
  PrivacyDetection,
  SanitizedInteractiveElement,
  SanitizedObservation,
} from '../../shared/contracts';
import { detectPiiInText, PII_TYPE_META } from './detect-pii';

/**
 * Outbound Privacy Gateway validator (browser- and Node-compatible).
 *
 * Security invariants:
 * - Fail-closed: any structural violation, forbidden key, residual PII match,
 *   or canary value match blocks transmission.
 * - Never includes raw sensitive values in rejection reasons or logs.
 * - Rejects RawObservation payloads and unredacted screenshots.
 * - Local canary registry is strictly in-memory only (never serialized,
 *   transmitted, logged, or persisted).
 */

export const MAX_URL_LENGTH = 2_048;

export interface PrivacyGuardResult {
  allowed: boolean;
  reason?: string;
  blockedCategories: string[];
  detections: PrivacyDetection[];
}

export interface VerifyOptions {
  /**
   * Optional list of known sensitive values (e.g. from the current redaction
   * session or synthetic canary test suite) that must NEVER appear in the
   * serialized outgoing payload.
   */
  knownRawValues?: readonly string[];
  /**
   * Whether to skip checking `task` text (used internally when validating an
   * observation immediately after sanitisation before a user task exists).
   */
  skipTaskCheck?: boolean;
}

/**
 * Typed, local-only canary registration contract for Member 1's browser layer.
 * Registered values remain strictly in memory for the current document lifecycle
 * and are checked automatically by `sendSanitizedToAgent()` before egress.
 */
export interface CanaryRegistration {
  documentId: string;
  values: readonly string[];
}

const documentCanaryStore = new Map<string, Set<string>>();

/**
 * Registers sensitive canary values locally in memory for a document ID.
 * Values are NEVER serialized, transmitted, logged, or persisted.
 */
export function registerCanaryValues(registration: CanaryRegistration): void {
  const docId = registration.documentId?.trim();
  if (!docId || !Array.isArray(registration.values)) return;

  let bucket = documentCanaryStore.get(docId);
  if (!bucket) {
    bucket = new Set<string>();
    documentCanaryStore.set(docId, bucket);
  }

  for (const raw of registration.values) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim();
    if (normalized.length >= 4) {
      bucket.add(normalized);
    }
  }
}

/**
 * Returns locally registered canary values for a document ID (in-memory only).
 */
export function getCanaryValuesForDocument(documentId: string): readonly string[] {
  const bucket = documentCanaryStore.get(documentId.trim());
  if (!bucket) return [];
  return Array.from(bucket);
}

/**
 * Removes locally registered canary values for a specific document ID.
 * Call when a tab closes or a fresh scan invalidates the previous document.
 */
export function clearCanaryValues(documentId: string): void {
  documentCanaryStore.delete(documentId.trim());
}

/**
 * Clears all locally registered canary values from memory.
 */
export function clearAllCanaryValues(): void {
  documentCanaryStore.clear();
}

const FORBIDDEN_OBSERVATION_KEYS = new Set([
  'visibleText',
  'rawText',
  'rawObservation',
  'rawScreenshot',
  'screenshot',
  'sanitizedScreenshot',
  'image',
  'imageData',
  'dataUrl',
  'stats',
  'password',
  'cookies',
  'localStorage',
  'sessionStorage',
]);

const FORBIDDEN_ELEMENT_KEYS = new Set([
  'value',
  'rawValue',
  'valueExcluded',
  'password',
]);

const SENSITIVE_TASK_KEYWORD_PATTERN =
  /\b(?:password|passwd|passcode|otp|one[- ]time[- ]code|cvv|cvc|pin|api[-_ ]?key|secret[-_ ]?key|private[-_ ]?key|access[-_ ]?token)\s*(?:is|=|:)\s*\S+/i;

const PLACEHOLDER_ONLY_PATTERN = /^\[(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|REDACTED)_\d+\]$/;

const UNSAFE_URL_SCHEME_PATTERN = /^(?:javascript|vbscript|data|blob|file):/i;

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

const SENSITIVE_QUERY_PARAM_PATTERN =
  /^(?:password|passwd|pwd|pass|secret|token|access_token|refresh_token|id_token|auth|api_?key|apikey|key|session|session_?id|sid|csrf|xsrf|otp|pin|cvv|cvc|csc|card|cc|email|e[-_]?mail|phone|mobile|tel|contact|pan|aadhaa?r|uid|upi|vpa|ifsc|account|acct|ssn|sig|signature|code|user|username)$/i;

/**
 * Validates that a navigation URL is strictly `http:` or `https:`, has no
 * embedded credentials, no control characters, and is at most 2,048 chars.
 */
export function isValidNavigationUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return false;
  if (CONTROL_CHAR_PATTERN.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidBoundingBox(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.width) &&
    isFiniteNumber(value.height)
  );
}

function isValidElementStructure(el: unknown): el is SanitizedInteractiveElement {
  if (!isPlainObject(el)) return false;
  for (const key of FORBIDDEN_ELEMENT_KEYS) {
    if (key in el && el[key] !== undefined) {
      return false;
    }
  }
  if (typeof el.id !== 'string' || el.id.trim().length === 0) return false;
  if (typeof el.tag !== 'string' || el.tag.trim().length === 0) return false;
  if (typeof el.isSensitiveField !== 'boolean') return false;
  if (typeof el.disabled !== 'boolean') return false;
  if (!isValidBoundingBox(el.boundingBox)) return false;

  const optionalStrings = [
    'type',
    'role',
    'label',
    'accessibleName',
    'text',
    'placeholder',
    'autocomplete',
    'sanitizedValue',
    'href',
  ];
  for (const field of optionalStrings) {
    if (el[field] !== undefined && typeof el[field] !== 'string') {
      return false;
    }
  }
  if (el.redacted !== undefined && typeof el.redacted !== 'boolean') {
    return false;
  }

  return true;
}

/**
 * Strictly validates that an unknown value conforms to `SanitizedObservation`
 * and contains no forbidden raw-observation or screenshot keys.
 */
export function validateSanitizedObservationStructure(
  candidate: unknown,
): { valid: true; observation: SanitizedObservation } | { valid: false; reason: string } {
  if (!isPlainObject(candidate)) {
    return { valid: false, reason: 'Observation must be a JSON object.' };
  }

  for (const forbidden of FORBIDDEN_OBSERVATION_KEYS) {
    if (forbidden in candidate && candidate[forbidden] !== undefined) {
      return {
        valid: false,
        reason: `Forbidden unsanitised field "${forbidden}" present in observation payload.`,
      };
    }
  }

  const requiredStrings = [
    'observationId',
    'documentId',
    'title',
    'url',
    'sanitizedText',
    'capturedAt',
    'verifiedAt',
  ];
  for (const key of requiredStrings) {
    if (typeof candidate[key] !== 'string') {
      return { valid: false, reason: `Missing or invalid string field "${key}".` };
    }
  }

  if (
    (candidate.observationId as string).trim().length === 0 ||
    (candidate.documentId as string).trim().length === 0
  ) {
    return { valid: false, reason: 'observationId and documentId must be non-empty.' };
  }

  if (candidate.tabId !== undefined && !isFiniteNumber(candidate.tabId)) {
    return { valid: false, reason: 'tabId must be a finite number when provided.' };
  }

  if (typeof candidate.truncated !== 'boolean') {
    return { valid: false, reason: 'truncated must be a boolean.' };
  }

  if (
    !Array.isArray(candidate.truncationReasons) ||
    !candidate.truncationReasons.every((item) => typeof item === 'string')
  ) {
    return { valid: false, reason: 'truncationReasons must be an array of strings.' };
  }

  if (!Array.isArray(candidate.headings)) {
    return { valid: false, reason: 'headings must be an array.' };
  }
  for (const heading of candidate.headings) {
    if (
      !isPlainObject(heading) ||
      !isFiniteNumber(heading.level) ||
      typeof heading.text !== 'string'
    ) {
      return { valid: false, reason: 'Each heading must contain numeric level and string text.' };
    }
  }

  if (!Array.isArray(candidate.elements)) {
    return { valid: false, reason: 'elements must be an array.' };
  }
  for (const el of candidate.elements) {
    if (!isValidElementStructure(el)) {
      return {
        valid: false,
        reason: 'One or more interactive elements are malformed or contain forbidden raw fields.',
      };
    }
  }

  return { valid: true, observation: candidate as unknown as SanitizedObservation };
}

function collectUrlIssues(rawUrl: string): string[] {
  const issues: string[] = [];
  const trimmed = rawUrl.trim();
  if (!trimmed) return issues;

  if (trimmed.length > MAX_URL_LENGTH) {
    issues.push('url_too_long');
    return issues;
  }

  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    issues.push('unsafe_url_control_chars');
    return issues;
  }

  if (UNSAFE_URL_SCHEME_PATTERN.test(trimmed)) {
    issues.push('unsafe_url_scheme');
    return issues;
  }

  try {
    const parsed =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? new URL(trimmed)
        : new URL(trimmed, 'https://relative.invalid');
    if (parsed.username || parsed.password) {
      issues.push('url_credentials');
    }
    for (const [key, val] of parsed.searchParams.entries()) {
      if (SENSITIVE_QUERY_PARAM_PATTERN.test(key) && !PLACEHOLDER_ONLY_PATTERN.test(val)) {
        issues.push('sensitive_url_param');
      }
    }
  } catch {
    // Non-URL strings are still scanned by text PII detector.
  }

  return issues;
}

function scanTextAccumulator(
  texts: string[],
): { blockedCategories: Set<string>; detections: PrivacyDetection[] } {
  const blockedCategories = new Set<string>();
  const counts = new Map<string, number>();

  for (const text of texts) {
    if (!text) continue;
    const matches = detectPiiInText(text);
    for (const match of matches) {
      blockedCategories.add(match.category);
      counts.set(match.type, (counts.get(match.type) ?? 0) + 1);
    }
  }

  const detections: PrivacyDetection[] = [];
  for (const [typeKey, count] of counts.entries()) {
    const meta = PII_TYPE_META[typeKey as keyof typeof PII_TYPE_META];
    if (meta) {
      detections.push({
        category: meta.category,
        count,
        placeholderPrefix: meta.placeholderPrefix,
        label: meta.label,
      });
    }
  }

  return { blockedCategories, detections };
}

function collectAllObservationStrings(observation: SanitizedObservation): string[] {
  const texts: string[] = [observation.title, observation.url, observation.sanitizedText];
  for (const heading of observation.headings) {
    texts.push(heading.text);
  }
  for (const el of observation.elements) {
    if (el.label) texts.push(el.label);
    if (el.accessibleName) texts.push(el.accessibleName);
    if (el.text) texts.push(el.text);
    if (el.placeholder) texts.push(el.placeholder);
    if (el.sanitizedValue) texts.push(el.sanitizedValue);
    if (el.href) texts.push(el.href);
  }
  for (const reason of observation.truncationReasons) {
    texts.push(reason);
  }
  return texts;
}

/**
 * Verifies user task text before allowing it to leave the browser.
 * Blocks obvious PII and inline secret assignments (e.g. "password: ...").
 */
export function verifyTaskText(task: string): PrivacyGuardResult {
  if (typeof task !== 'string' || task.trim().length === 0) {
    return {
      allowed: false,
      reason: 'Task must be a non-empty string.',
      blockedCategories: ['malformed_task'],
      detections: [],
    };
  }

  const trimmed = task.trim();
  const { blockedCategories, detections } = scanTextAccumulator([trimmed]);

  if (SENSITIVE_TASK_KEYWORD_PATTERN.test(trimmed)) {
    blockedCategories.add('sensitive_field');
    detections.push({
      category: 'sensitive_field',
      count: 1,
      placeholderPrefix: 'REDACTED',
      label: 'Secret or Credential in Task',
    });
  }

  if (blockedCategories.size > 0) {
    return {
      allowed: false,
      reason:
        'User task appears to contain sensitive information. Remove PII or secrets before sending to the AI.',
      blockedCategories: Array.from(blockedCategories),
      detections,
    };
  }

  return {
    allowed: true,
    blockedCategories: [],
    detections: [],
  };
}

/**
 * Verifies a `SanitizedObservation` (and optional `task`) before outbound egress.
 * Automatically checks any locally registered canary values for `observation.documentId`
 * in addition to any explicitly supplied `options.knownRawValues`.
 * Also reused on the AI backend for defense-in-depth validation.
 */
export function verifyOutgoingPayload(
  observationCandidate: unknown,
  task?: string,
  options?: VerifyOptions,
): PrivacyGuardResult {
  try {
    const structure = validateSanitizedObservationStructure(observationCandidate);
    if (!structure.valid) {
      return {
        allowed: false,
        reason: structure.reason,
        blockedCategories: ['malformed_payload'],
        detections: [],
      };
    }

    const observation = structure.observation;
    const blockedCategories = new Set<string>();
    const detections: PrivacyDetection[] = [];

    // 1. Validate user task text when present.
    if (!options?.skipTaskCheck && task !== undefined) {
      const taskCheck = verifyTaskText(task);
      if (!taskCheck.allowed) {
        return taskCheck;
      }
    }

    // 2. Ensure sensitive fields never carry unredacted values.
    for (const el of observation.elements) {
      if (el.isSensitiveField || (el.type ?? '').toLowerCase() === 'password') {
        if (el.sanitizedValue && !PLACEHOLDER_ONLY_PATTERN.test(el.sanitizedValue)) {
          blockedCategories.add('sensitive_field');
          detections.push({
            category: 'sensitive_field',
            count: 1,
            placeholderPrefix: 'REDACTED',
            label: 'Unredacted Sensitive Field Value',
          });
        }
      }
    }

    // 3. Validate top-level URL and element hrefs.
    const urlIssues = new Set<string>(collectUrlIssues(observation.url));
    for (const el of observation.elements) {
      if (el.href) {
        for (const issue of collectUrlIssues(el.href)) {
          urlIssues.add(issue);
        }
      }
    }
    for (const issue of urlIssues) {
      blockedCategories.add(issue);
    }

    // 4. Scan all string fields for residual PII (including percent-decoded URLs).
    const strings = collectAllObservationStrings(observation);
    const decodedStrings: string[] = [];
    for (const value of strings) {
      decodedStrings.push(value);
      if (value.includes('%')) {
        try {
          const decoded = decodeURIComponent(value);
          if (decoded !== value) decodedStrings.push(decoded);
        } catch {
          // Ignore malformed percent-encoding.
        }
      }
    }

    const textScan = scanTextAccumulator(decodedStrings);
    for (const cat of textScan.blockedCategories) {
      blockedCategories.add(cat);
    }
    detections.push(...textScan.detections);

    // 5. Check serialized JSON payload against explicit AND locally registered canary values.
    const mergedCanaries = new Set<string>(getCanaryValuesForDocument(observation.documentId));
    if (options?.knownRawValues) {
      for (const rawValue of options.knownRawValues) {
        if (typeof rawValue === 'string' && rawValue.trim().length >= 4) {
          mergedCanaries.add(rawValue.trim());
        }
      }
    }

    if (mergedCanaries.size > 0) {
      const serialized = JSON.stringify(observation).toLowerCase();
      for (const rawValue of mergedCanaries) {
        const normalized = rawValue.toLowerCase();
        if (serialized.includes(normalized)) {
          blockedCategories.add('canary_leak');
        }
      }
    }

    if (blockedCategories.size > 0) {
      return {
        allowed: false,
        reason: 'Sanitisation could not be verified',
        blockedCategories: Array.from(blockedCategories),
        detections,
      };
    }

    return {
      allowed: true,
      blockedCategories: [],
      detections: [],
    };
  } catch {
    return {
      allowed: false,
      reason: 'Sanitisation could not be verified',
      blockedCategories: ['gateway_error'],
      detections: [],
    };
  }
}
