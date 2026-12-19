import type {
  PrivacyCategory,
  PrivacyDetection,
} from '../../shared/contracts';
import {
  detectPiiInText,
  PII_TYPE_META,
  type DetailedPiiType,
  type PiiMatch,
} from './detect-pii.ts';

/**
 * Local redaction engine for AgentKavach (browser-compatible, in-memory only).
 *
 * Guarantees:
 * - Stable typed placeholders across a single observation session
 *   (e.g. identical emails map to `[EMAIL_1]` in text, headings, labels, and URLs).
 * - Sensitive URL query parameters and userinfo credentials are stripped/redacted.
 * - Never logs or exposes raw sensitive values in `PrivacyDetection` metadata.
 */

const SENSITIVE_QUERY_PARAM_PATTERN =
  /^(?:password|passwd|pwd|pass|secret|token|access_token|refresh_token|id_token|auth|api_?key|apikey|key|session|session_?id|sid|csrf|xsrf|otp|pin|cvv|cvc|csc|card|cc|email|e[-_]?mail|phone|mobile|tel|contact|pan|aadhaa?r|uid|upi|vpa|ifsc|account|acct|ssn|sig|signature|code|user|username)$/i;

interface DetectionAggregate {
  category: PrivacyCategory;
  placeholderPrefix: string;
  label: string;
  count: number;
}

function normalizeForPlaceholderKey(type: DetailedPiiType, rawValue: string): string {
  switch (type) {
    case 'email':
    case 'upi':
    case 'pan':
    case 'ifsc':
      return `${type}:${rawValue.trim().toLowerCase()}`;
    case 'secret':
      // Preserve case for credentials so distinct secrets get distinct placeholders.
      return `${type}:${rawValue.trim()}`;
    case 'credit_card':
    case 'aadhaar':
      return `${type}:${rawValue.replace(/\D/g, '')}`;
    case 'phone': {
      const digits = rawValue.replace(/\D/g, '');
      const national =
        digits.length === 12 && digits.startsWith('91')
          ? digits.slice(2)
          : digits.length === 11 && digits.startsWith('0')
            ? digits.slice(1)
            : digits;
      return `${type}:${national}`;
    }
  }
}

export class RedactionSession {
  private readonly valueToPlaceholder = new Map<string, string>();
  private readonly prefixCounters = new Map<string, number>();
  private readonly detectionMap = new Map<string, DetectionAggregate>();
  private sensitiveFieldCount = 0;

  /**
   * Returns a stable typed placeholder for a matched PII value within this session.
   * Increments detection count for each occurrence found in the observation.
   */
  private registerMatch(match: PiiMatch): string {
    const key = normalizeForPlaceholderKey(match.type, match.value);
    let placeholder = this.valueToPlaceholder.get(key);
    if (!placeholder) {
      const nextIndex = (this.prefixCounters.get(match.placeholderPrefix) ?? 0) + 1;
      this.prefixCounters.set(match.placeholderPrefix, nextIndex);
      placeholder = `[${match.placeholderPrefix}_${nextIndex}]`;
      this.valueToPlaceholder.set(key, placeholder);
    }

    const meta = PII_TYPE_META[match.type];
    const existing = this.detectionMap.get(match.type);
    if (existing) {
      existing.count += 1;
    } else {
      this.detectionMap.set(match.type, {
        category: meta.category,
        placeholderPrefix: meta.placeholderPrefix,
        label: meta.label,
        count: 1,
      });
    }

    return placeholder;
  }

  /**
   * Records a synthetic redacted placeholder for a sensitive form field
   * whose value was excluded or redacted without reading its raw secret.
   */
  recordSensitiveField(count = 1): void {
    this.sensitiveFieldCount += count;
  }

  /**
   * Returns the next generic redacted placeholder (e.g. `[REDACTED_1]`).
   */
  nextGenericPlaceholder(): string {
    const nextIndex = (this.prefixCounters.get('REDACTED') ?? 0) + 1;
    this.prefixCounters.set('REDACTED', nextIndex);
    return `[REDACTED_${nextIndex}]`;
  }

  /**
   * Redacts all detected PII spans in a plain text string using stable placeholders.
   */
  redactText(input: string): { text: string; redacted: boolean } {
    if (!input) {
      return { text: input, redacted: false };
    }

    const matches = detectPiiInText(input);
    if (matches.length === 0) {
      return { text: input, redacted: false };
    }

    let result = '';
    let cursor = 0;
    for (const match of matches) {
      result += input.slice(cursor, match.start);
      result += this.registerMatch(match);
      cursor = match.end;
    }
    result += input.slice(cursor);

    return { text: result, redacted: true };
  }

  /**
   * Sanitizes a URL by:
   * - Stripping embedded userinfo credentials (`user:pass@host`)
   * - Redacting sensitive query parameter names and any PII inside parameter values
   * - Redacting any PII inside path segments or hash fragments
   */
  redactUrl(rawUrl: string): { url: string; redacted: boolean } {
    if (!rawUrl) {
      return { url: rawUrl, redacted: false };
    }

    // Reject unsafe non-web URL schemes explicitly.
    const trimmed = rawUrl.trim();
    if (/^(?:javascript|vbscript|data|blob|file):/i.test(trimmed)) {
      return { url: '[REDACTED_URL]', redacted: true };
    }

    let parsed: URL;
    let isRelative = false;
    try {
      parsed = new URL(trimmed);
    } catch {
      try {
        parsed = new URL(trimmed, 'https://relative.invalid');
        isRelative = true;
      } catch {
        const textResult = this.redactText(trimmed);
        return { url: textResult.text, redacted: textResult.redacted };
      }
    }

    let redacted = false;

    // 1. Strip userinfo credentials if present.
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
      redacted = true;
    }

    // 2. Sanitize pathname (decode safely for PII scanning).
    if (parsed.pathname) {
      let decodedPath = parsed.pathname;
      try {
        decodedPath = decodeURIComponent(parsed.pathname);
      } catch {
        // Keep raw pathname if percent-encoding is malformed.
      }
      const pathResult = this.redactText(decodedPath);
      if (pathResult.redacted) {
        parsed.pathname = pathResult.text;
        redacted = true;
      }
    }

    // 3. Sanitize query parameters.
    if (parsed.search) {
      const sanitizedParams: string[] = [];
      for (const [rawKey, rawVal] of parsed.searchParams.entries()) {
        if (SENSITIVE_QUERY_PARAM_PATTERN.test(rawKey)) {
          // If the value matches a known PII type, register it for a stable typed placeholder;
          // otherwise use a generic redacted placeholder.
          const valResult = this.redactText(rawVal);
          const safeVal = valResult.redacted ? valResult.text : this.nextGenericPlaceholder();
          if (!valResult.redacted) {
            this.recordSensitiveField(1);
          }
          sanitizedParams.push(`${encodeURIComponent(rawKey)}=${encodeURIComponent(safeVal)}`);
          redacted = true;
        } else {
          const valResult = this.redactText(rawVal);
          if (valResult.redacted) {
            redacted = true;
            sanitizedParams.push(
              `${encodeURIComponent(rawKey)}=${encodeURIComponent(valResult.text)}`,
            );
          } else {
            sanitizedParams.push(`${encodeURIComponent(rawKey)}=${encodeURIComponent(rawVal)}`);
          }
        }
      }
      parsed.search = sanitizedParams.length > 0 ? `?${sanitizedParams.join('&')}` : '';
    }

    // 4. Sanitize hash fragment.
    if (parsed.hash && parsed.hash.length > 1) {
      let decodedHash = parsed.hash.slice(1);
      try {
        decodedHash = decodeURIComponent(decodedHash);
      } catch {
        // Keep raw fragment.
      }
      const hashResult = this.redactText(decodedHash);
      if (hashResult.redacted) {
        parsed.hash = `#${hashResult.text}`;
        redacted = true;
      }
    }

    if (isRelative) {
      return {
        url: `${parsed.pathname}${parsed.search}${parsed.hash}`,
        redacted,
      };
    }

    // Restore clean bracket characters in placeholders (URL encoding turns `[` into `%5B`).
    const finalUrl = parsed
      .toString()
      .replace(/%5B((?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+)%5D/g, '[$1]');

    return { url: finalUrl, redacted };
  }

  /**
   * Returns aggregated, PII-free detection metadata suitable for UI display and logging.
   */
  getDetections(): PrivacyDetection[] {
    const detections: PrivacyDetection[] = [];
    for (const entry of this.detectionMap.values()) {
      detections.push({
        category: entry.category,
        count: entry.count,
        placeholderPrefix: entry.placeholderPrefix,
        label: entry.label,
      });
    }
    if (this.sensitiveFieldCount > 0) {
      detections.push({
        category: 'sensitive_field',
        count: this.sensitiveFieldCount,
        placeholderPrefix: 'REDACTED',
        label: 'Sensitive Field',
      });
    }
    return detections;
  }

  /**
   * Returns true if any exact raw sensitive value seen during this session
   * still appears verbatim inside the provided serialized string.
   *
   * Note: We keep a private list of raw values only for the lifetime of this
   * single synchronous sanitisation call so self-verification can fail closed.
   */
  getTrackedRawValuesForVerification(): string[] {
    return Array.from(this.valueToPlaceholder.keys())
      .map((entry) => entry.slice(entry.indexOf(':') + 1))
      .filter((v) => v.length >= 4);
  }
}

/**
 * Convenience helper for single-string redaction.
 */
export function redactText(input: string): {
  sanitizedText: string;
  detections: PrivacyDetection[];
  redacted: boolean;
} {
  const session = new RedactionSession();
  const result = session.redactText(input);
  return {
    sanitizedText: result.text,
    detections: session.getDetections(),
    redacted: result.redacted,
  };
}
