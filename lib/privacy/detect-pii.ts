import type { PrivacyCategory, RawInteractiveElement } from '../../shared/contracts';

/**
 * Local PII detection engine for AgentKavach (browser-compatible, zero Node deps).
 *
 * Design principles:
 * - Regex matches are heuristics, not proof of identity validity.
 * - Credit/debit card candidates require Luhn validation.
 * - Aadhaar-shaped identifiers require UIDAI-shaped leading digit [2-9] and
 *   cannot be part of a longer card number.
 * - Ordinary numbers (e.g. years, small counts, prices) are left untouched.
 * - Never reads or processes password field values.
 * - Never logs raw matched values.
 */

export type DetailedPiiType =
  | 'email'
  | 'phone'
  | 'pan'
  | 'aadhaar'
  | 'credit_card'
  | 'upi'
  | 'ifsc'
  | 'secret';

export interface PiiTypeMeta {
  type: DetailedPiiType;
  category: PrivacyCategory;
  placeholderPrefix: string;
  label: string;
  priority: number;
}

export const PII_TYPE_META: Record<DetailedPiiType, PiiTypeMeta> = {
  credit_card: {
    type: 'credit_card',
    category: 'financial',
    placeholderPrefix: 'CARD',
    label: 'Card Number',
    priority: 100,
  },
  secret: {
    type: 'secret',
    category: 'sensitive_field',
    placeholderPrefix: 'SECRET',
    label: 'Credential / Secret',
    priority: 95,
  },
  aadhaar: {
    type: 'aadhaar',
    category: 'other',
    placeholderPrefix: 'AADHAAR',
    label: 'Aadhaar-shaped ID',
    priority: 90,
  },
  ifsc: {
    type: 'ifsc',
    category: 'financial',
    placeholderPrefix: 'IFSC',
    label: 'IFSC Code',
    priority: 85,
  },
  pan: {
    type: 'pan',
    category: 'financial',
    placeholderPrefix: 'PAN',
    label: 'PAN Identifier',
    priority: 80,
  },
  email: {
    type: 'email',
    category: 'email',
    placeholderPrefix: 'EMAIL',
    label: 'Email Address',
    priority: 75,
  },
  upi: {
    type: 'upi',
    category: 'financial',
    placeholderPrefix: 'UPI',
    label: 'UPI ID',
    priority: 70,
  },
  phone: {
    type: 'phone',
    category: 'phone',
    placeholderPrefix: 'PHONE',
    label: 'Phone Number',
    priority: 65,
  },
};

/** Internal match record used strictly in memory during local sanitisation. */
export interface PiiMatch {
  type: DetailedPiiType;
  category: PrivacyCategory;
  placeholderPrefix: string;
  start: number;
  end: number;
  value: string;
}

const KNOWN_UPI_HANDLES = new Set([
  'upi',
  'ybl',
  'ibl',
  'axl',
  'okaxis',
  'okhdfcbank',
  'okicici',
  'oksbi',
  'paytm',
  'apl',
  'sbi',
  'icici',
  'hdfcbank',
  'kotak',
  'indus',
  'pnb',
  'barodampay',
  'unionbank',
  'fbl',
  'airtel',
  'jio',
  'freecharge',
  'amazonpay',
  'waaxis',
  'wahdfcbank',
  'waicici',
  'wasbi',
  'jupiteraxis',
  'sliceaxis',
  'naviaxis',
  'superyes',
  'ptyes',
  'ptaxis',
  'pthdfc',
  'ptsbi',
  'yescred',
  'yespop',
  'fam',
  'ikwik',
  'mbk',
  'pingpay',
  'rbl',
  'idbi',
  'federal',
  'mahb',
  'boi',
  'cnrb',
  'cbin',
  'indianbk',
  'iob',
  'ucobank',
  'dbs',
  'hsbc',
  'sc',
  'citi',
  'axisbank',
  'aubank',
  'equitas',
  'idfcbank',
  'postbank',
  'kvb',
  'tmb',
  'csb',
  'sib',
  'bandhan',
  'yesbank',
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

const SENSITIVE_FIELD_LABEL_PATTERN =
  /\b(password|passcode|pin|otp|one[- ]time[- ]code|cvv|cvc|csc|card\s*number|debit\s*card|credit\s*card|aadhaa?r|pan\s*(?:number|card|no\.?)?|ifsc|upi\s*(?:id|pin|handle)?|bank\s*account|account\s*number|routing\s*number|ssn|social\s*security|api\s*key|secret\s*key|private\s*key|access\s*token)\b/i;

const PAN_CONTEXT_PATTERN = /\b(pan|permanent\s+account|income\s+tax|tax\s+id)\b/i;
const AADHAAR_CONTEXT_PATTERN = /\b(aadhaa?r|uidai|uid)\b/i;
const UPI_CONTEXT_PATTERN = /\b(upi|vpa|bhim|gpay|phonepe|paytm)\b/i;
const IFSC_CONTEXT_PATTERN = /\b(ifsc|branch\s+code|neft|rtgs|imps|bank)\b/i;

const PLACEHOLDER_SPAN_PATTERN = /\[(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+\]/g;

const MAX_SECRET_VALUE_LENGTH = 128;
const MIN_SECRET_VALUE_LENGTH = 4;

/**
 * Common non-secret words that often follow labels in documentation or forms
 * (e.g. "Password: required", "API Key: none") and must not be redacted.
 */
const NON_SECRET_PLACEHOLDER_WORDS = new Set([
  'none',
  'null',
  'undefined',
  'true',
  'false',
  'required',
  'optional',
  'hidden',
  'empty',
  'unknown',
  'omitted',
  'redacted',
  'example',
  'placeholder',
  'forgotten',
  'reset',
  'change',
  'update',
  'enter',
  'your',
  'here',
  'masked',
  'invalid',
  'expired',
  'missing',
]);

/**
 * Detects high-confidence labelled credentials and secrets in visible text.
 * Supports same-line (`Password for all users: secret_sauce`, `Access Token = abc123xyz`)
 * and immediate-next-line (`Password for all users:\nsecret_sauce`) formats.
 *
 * Avoids ordinary sentences without an explicit `:` or `=` delimiter and caps
 * captured token length so entire paragraphs are never consumed.
 */
function findLabelledSecretMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const pattern =
    /\b(?:default\s+password|password|passcode|api[\s_-]?key|secret[\s_-]?key|client[\s_-]?secret|access[\s_-]?token|refresh[\s_-]?token|bearer[\s_-]?token|private[\s_-]?key)(?:[ \t]+(?:for|is|of|to|on|the|all|demo|test|default|admin|user|users|account|accounts|login|app|service|env|environment|client)){0,4}[ \t]*[:=](?:[ \t]*|[ \t]*\r?\n[ \t]*)([^\s,;'"<>\]\[)]+)/gi;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const rawCandidate = match[1];
    if (!rawCandidate) continue;

    // Strip trailing sentence punctuation without losing inner chars like `_` or `-`.
    const cleaned = rawCandidate.replace(/[.,;!?]+$/, '');
    if (cleaned.length < MIN_SECRET_VALUE_LENGTH || cleaned.length > MAX_SECRET_VALUE_LENGTH) {
      continue;
    }

    // Never re-redact already-redacted placeholder tokens.
    if (/^\[?(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+\]?$/i.test(cleaned)) {
      continue;
    }

    // Skip common English documentation words.
    if (NON_SECRET_PLACEHOLDER_WORDS.has(cleaned.toLowerCase())) {
      continue;
    }

    // Locate the exact start offset of the captured value inside the full match
    // so only the credential value is replaced (preserving the descriptive label).
    const valueOffsetInMatch = match[0].lastIndexOf(rawCandidate);
    if (valueOffsetInMatch < 0) continue;

    const start = match.index + valueOffsetInMatch;
    const end = start + cleaned.length;
    const meta = PII_TYPE_META.secret;

    matches.push({
      type: 'secret',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value: cleaned,
    });
  }

  return matches;
}

/**
 * Computes Luhn checksum validity for a candidate payment card number.
 */
export function passesLuhnCheck(rawCandidate: string): boolean {
  const digits = rawCandidate.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) {
    return false;
  }
  // Reject trivial repeated-digit strings (e.g. 0000000000000000).
  if (/^(\d)\1+$/.test(digits)) {
    return false;
  }

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  return sum % 10 === 0;
}

/**
 * Returns true when the given text offset lies inside an already-redacted placeholder.
 */
function getPlaceholderRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  PLACEHOLDER_SPAN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PLACEHOLDER_SPAN_PATTERN.exec(text)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

function isInsideRanges(
  start: number,
  end: number,
  ranges: Array<[number, number]>,
): boolean {
  for (const [rs, re] of ranges) {
    if (start < re && end > rs) {
      return true;
    }
  }
  return false;
}

function hasContextNearby(
  text: string,
  start: number,
  end: number,
  pattern: RegExp,
  windowChars = 32,
): boolean {
  const sliceStart = Math.max(0, start - windowChars);
  const sliceEnd = Math.min(text.length, end + windowChars);
  return pattern.test(text.slice(sliceStart, sliceEnd));
}

function isDigitChar(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

function isWordLikeChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9]/.test(ch);
}

/**
 * Detects candidate credit/debit cards (13–19 digits with optional single spaces/hyphens)
 * that pass Luhn validation.
 */
function findCreditCardMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const regex = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;

    // Avoid swallowing trailing/leading hyphenated words.
    const trimmed = raw.trimEnd();
    const digits = trimmed.replace(/[\s-]/g, '');
    if (digits.length < 13 || digits.length > 19) continue;

    // Require consistent separators: either none, all spaces, or all hyphens.
    const hasSpace = trimmed.includes(' ');
    const hasHyphen = trimmed.includes('-');
    if (hasSpace && hasHyphen) continue;

    if (!passesLuhnCheck(trimmed)) continue;

    const meta = PII_TYPE_META.credit_card;
    matches.push({
      type: 'credit_card',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end: start + trimmed.length,
      value: trimmed,
    });
  }
  return matches;
}

/**
 * Detects email addresses while avoiding trailing punctuation and placeholders.
 */
function findEmailMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const regex =
    /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}(?![A-Za-z0-9_-]|\.[A-Za-z0-9])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const value = match[0];
    const meta = PII_TYPE_META.email;
    matches.push({
      type: 'email',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start: match.index,
      end: match.index + value.length,
      value,
    });
  }
  return matches;
}

/**
 * Detects UPI Virtual Payment Addresses (e.g. name@ybl, merchant@okaxis).
 * Does not match email addresses (which contain dots in the domain part).
 */
function findUpiMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const regex =
    /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._-]{2,64})@([A-Za-z0-9]{2,32})(?![A-Za-z0-9._-])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const full = match[0];
    const handle = match[2]?.toLowerCase() ?? '';
    const start = match.index;
    const end = start + full.length;

    // Must not be followed immediately by a dot + TLD (email domain).
    if (text[end] === '.' && /[A-Za-z]/.test(text[end + 1] ?? '')) {
      continue;
    }

    const isKnownHandle = KNOWN_UPI_HANDLES.has(handle);
    const hasContext = hasContextNearby(text, start, end, UPI_CONTEXT_PATTERN);
    if (!isKnownHandle && !hasContext) {
      continue;
    }

    const meta = PII_TYPE_META.upi;
    matches.push({
      type: 'upi',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value: full,
    });
  }
  return matches;
}

/**
 * Detects Indian PAN identifiers (ABCDE1234F).
 * Uppercase matches are accepted directly; lowercase matches require nearby PAN context.
 */
function findPanMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const regex = /(?<![A-Za-z0-9])[A-Za-z]{5}[0-9]{4}[A-Za-z](?![A-Za-z0-9])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const value = match[0];
    const start = match.index;
    const end = start + value.length;

    const isAllUppercase = value === value.toUpperCase();
    if (!isAllUppercase && !hasContextNearby(text, start, end, PAN_CONTEXT_PATTERN)) {
      continue;
    }

    const meta = PII_TYPE_META.pan;
    matches.push({
      type: 'pan',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value,
    });
  }
  return matches;
}

/**
 * Detects Indian IFSC codes (11 chars: 4 uppercase letters, '0', 6 alphanumeric).
 */
function findIfscMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const regex = /(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const value = match[0];
    const start = match.index;
    const end = start + value.length;

    // Require either nearby banking context or at least 2 digits in the branch code
    // to reduce false positives on rare all-letter codes.
    const branchPart = value.slice(5);
    const digitCount = (branchPart.match(/\d/g) ?? []).length;
    if (digitCount < 2 && !hasContextNearby(text, start, end, IFSC_CONTEXT_PATTERN)) {
      continue;
    }

    const meta = PII_TYPE_META.ifsc;
    matches.push({
      type: 'ifsc',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value,
    });
  }
  return matches;
}

/**
 * Detects Aadhaar-shaped 12-digit identifiers (starting with [2-9]).
 * Accepts grouped `XXXX XXXX XXXX` / `XXXX-XXXX-XXXX` or ungrouped 12 digits.
 * Avoids ordinary numbers and never claims identity validity.
 */
function findAadhaarMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  // Grouped: 4-4-4 with consistent separator (space or hyphen)
  const groupedRegex = /(?<!\d)([2-9]\d{3})([ -])(\d{4})\2(\d{4})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = groupedRegex.exec(text)) !== null) {
    const value = match[0];
    const start = match.index;
    const end = start + value.length;

    const digits = value.replace(/[ -]/g, '');
    if (/^(\d)\1+$/.test(digits)) continue;

    // Check not bordered by another word char for hyphenated tokens.
    if (isDigitChar(text[start - 1]) || isDigitChar(text[end])) continue;

    const meta = PII_TYPE_META.aadhaar;
    matches.push({
      type: 'aadhaar',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value,
    });
  }

  // Ungrouped: 12 consecutive digits starting with [2-9]
  const ungroupedRegex = /(?<![A-Za-z0-9])[2-9]\d{11}(?![A-Za-z0-9])/g;
  while ((match = ungroupedRegex.exec(text)) !== null) {
    const value = match[0];
    const start = match.index;
    const end = start + value.length;

    if (/^(\d)\1+$/.test(value)) continue;

    // Avoid false positives on Unix millisecond timestamps (13 digits handled by lookahead,
    // but 12-digit timestamps starting with 9 or obvious prefixes are guarded).
    if (isWordLikeChar(text[start - 1]) || isWordLikeChar(text[end])) continue;

    // Also exclude if prefixed by +91 (Indian phone number edge case).
    const prefixSlice = text.slice(Math.max(0, start - 4), start);
    if (/(?:\+91[\s-]?)$/.test(prefixSlice)) continue;

    // Note: allow ungrouped 12-digit [2-9]\d{11} either with context or standalone
    // when it doesn't look like a repeating filler.
    const meta = PII_TYPE_META.aadhaar;
    matches.push({
      type: 'aadhaar',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value,
    });
  }

  // Contextual boost check is reserved for future confidence scoring.
  void AADHAAR_CONTEXT_PATTERN;
  return matches;
}

/**
 * Detects Indian mobile phone numbers:
 * - Optional +91 / 91 / 0 prefix
 * - Optional space/hyphen separators (e.g. +91 98765 43210, 98765-43210, 9876543210)
 * - Leading subscriber digit must be 6-9
 */
function findIndianPhoneMatches(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const regex =
    /(?<!\d)(?:(?:\+91[\s-]?|(?<![A-Za-z0-9])91[\s-]+|(?<![A-Za-z0-9])0))?([6-9]\d{4}[\s-]?\d{5}|[6-9]\d{2}[\s-]\d{3}[\s-]\d{4}|[6-9]\d{9})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const value = match[0];
    const start = match.index;
    const end = start + value.length;

    // Do not match inside alphanumeric identifiers (e.g. order IDs like ORD9876543210).
    if (/[A-Za-z]/.test(text[start - 1] ?? '') || /[A-Za-z]/.test(text[end] ?? '')) {
      continue;
    }

    const digitsOnly = value.replace(/\D/g, '');
    // Subscriber part must be 10 digits starting with 6-9.
    const national =
      digitsOnly.length === 12 && digitsOnly.startsWith('91')
        ? digitsOnly.slice(2)
        : digitsOnly.length === 11 && digitsOnly.startsWith('0')
          ? digitsOnly.slice(1)
          : digitsOnly;

    if (national.length !== 10 || !/^[6-9]\d{9}$/.test(national)) {
      continue;
    }
    if (/^(\d)\1+$/.test(national)) {
      continue;
    }

    const meta = PII_TYPE_META.phone;
    matches.push({
      type: 'phone',
      category: meta.category,
      placeholderPrefix: meta.placeholderPrefix,
      start,
      end,
      value,
    });
  }
  return matches;
}

/**
 * Resolves overlapping matches by keeping the higher-priority (then longer) match.
 */
function resolveOverlaps(candidates: PiiMatch[]): PiiMatch[] {
  const sorted = [...candidates].sort((a, b) => {
    const prioDiff = PII_TYPE_META[b.type].priority - PII_TYPE_META[a.type].priority;
    if (prioDiff !== 0) return prioDiff;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const accepted: PiiMatch[] = [];
  for (const candidate of sorted) {
    const overlaps = accepted.some(
      (existing) => candidate.start < existing.end && candidate.end > existing.start,
    );
    if (!overlaps) {
      accepted.push(candidate);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

/**
 * Runs all local PII detectors against a text string.
 * Skips already-redacted placeholder tokens such as `[EMAIL_1]`.
 */
export function detectPiiInText(text: string): PiiMatch[] {
  if (!text || text.length === 0) {
    return [];
  }

  const placeholderRanges = getPlaceholderRanges(text);
  const rawMatches: PiiMatch[] = [
    ...findCreditCardMatches(text),
    ...findLabelledSecretMatches(text),
    ...findAadhaarMatches(text),
    ...findIfscMatches(text),
    ...findPanMatches(text),
    ...findEmailMatches(text),
    ...findUpiMatches(text),
    ...findIndianPhoneMatches(text),
  ].filter((m) => !isInsideRanges(m.start, m.end, placeholderRanges));

  return resolveOverlaps(rawMatches);
}

export interface SensitiveFieldAssessment {
  isSensitive: boolean;
  excludeValue: boolean;
  isPasswordField: boolean;
  reasons: string[];
}

/**
 * Evaluates form-field metadata (type, autocomplete, label, accessibleName, placeholder)
 * to determine whether the field is sensitive and whether its value must be excluded.
 *
 * IMPORTANT: Never inspects `element.value`!
 */
export function assessSensitiveFieldMetadata(
  element: Pick<
    RawInteractiveElement,
    | 'tag'
    | 'type'
    | 'autocomplete'
    | 'label'
    | 'accessibleName'
    | 'placeholder'
    | 'isSensitiveField'
    | 'valueExcluded'
  >,
): SensitiveFieldAssessment {
  const reasons: string[] = [];
  const inputType = (element.type ?? '').toLowerCase();
  const isPasswordField = inputType === 'password';

  if (isPasswordField) {
    reasons.push('password_input_type');
  } else if (FORBIDDEN_INPUT_TYPES.has(inputType)) {
    reasons.push(`forbidden_input_type:${inputType}`);
  }

  if (element.autocomplete) {
    const tokens = element.autocomplete.toLowerCase().split(/\s+/);
    for (const token of tokens) {
      if (SENSITIVE_AUTOCOMPLETE_TOKENS.has(token)) {
        reasons.push(`sensitive_autocomplete:${token}`);
      }
    }
  }

  if (element.isSensitiveField) {
    reasons.push('marked_sensitive_by_extractor');
  }

  if (element.valueExcluded) {
    reasons.push('value_excluded_by_extractor');
  }

  const metadataText = [element.label, element.accessibleName, element.placeholder]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .join(' ');

  if (metadataText && SENSITIVE_FIELD_LABEL_PATTERN.test(metadataText)) {
    reasons.push('sensitive_field_metadata');
  }

  const isSensitive = reasons.length > 0;
  const excludeValue =
    isPasswordField ||
    FORBIDDEN_INPUT_TYPES.has(inputType) ||
    element.valueExcluded ||
    element.isSensitiveField ||
    reasons.some((r) => r.startsWith('sensitive_autocomplete:')) ||
    reasons.includes('sensitive_field_metadata');

  return {
    isSensitive,
    excludeValue,
    isPasswordField,
    reasons,
  };
}
