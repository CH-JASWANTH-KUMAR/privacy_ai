import type { AgentAction, ElementValidationSnapshot } from './contracts';
import {
  computeElementIdentity,
  isElementVisible,
  type RegisteredElementEntry,
} from './extract';

const APPROVED_CLICK_TAGS = new Set(['a', 'button', 'summary']);

const APPROVED_CLICK_ROLES = new Set([
  'button',
  'link',
  'tab',
  'menuitem',
  'checkbox',
  'radio',
  'switch',
  'option',
]);

const APPROVED_INPUT_CLICK_TYPES = new Set(['button', 'checkbox', 'radio']);

const HIGH_IMPACT_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(pay\s*now|complete\s*purchase|place\s*order|buy\s*now|confirm\s*payment|checkout|send\s*money|wire\s*transfer|authorize\s*payment)\b/i,
    reason: 'Financial or purchase action requires direct manual completion.',
  },
  {
    pattern: /\b(delete\s*account|delete\s*permanently|remove\s*account|close\s*account|destroy|erase\s*data|wipe|purge|deactivate\s*account)\b/i,
    reason: 'Destructive account or data deletion action is blocked.',
  },
  {
    pattern: /\b(confirm\s*delete|permanently\s*delete|revoke\s*all|reset\s*password|change\s*password|transfer\s*ownership)\b/i,
    reason: 'High-impact security or irreversible action is blocked.',
  },
];

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  origin?: string;
  reason?: string;
}

export function validateNavigationUrl(rawUrl: string): UrlValidationResult {
  if (typeof rawUrl !== 'string') {
    return { valid: false, reason: 'Navigation URL is missing.' };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { valid: false, reason: 'Navigation URL is empty.' };
  }

  if (trimmed.length > 2048) {
    return { valid: false, reason: 'Navigation URL exceeds maximum allowed length.' };
  }

  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { valid: false, reason: 'Navigation URL contains invalid control characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Navigation URL is malformed.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Unsafe URL scheme "${parsed.protocol}" is blocked. Only http: and https: are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: 'Navigation URLs containing embedded credentials are blocked.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.href,
    origin: parsed.origin,
  };
}

export function isApprovedClickElement(
  tag: string,
  role?: string,
  type?: string,
): boolean {
  const normalizedTag = tag.toLowerCase();
  const normalizedRole = role?.toLowerCase();
  const normalizedType = type?.toLowerCase();

  if (APPROVED_CLICK_TAGS.has(normalizedTag)) {
    return true;
  }

  if (normalizedTag === 'input') {
    if (normalizedType === 'submit') {
      return false; // Prevent automatic form submission
    }
    return normalizedType ? APPROVED_INPUT_CLICK_TYPES.has(normalizedType) : false;
  }

  if (normalizedRole && APPROVED_CLICK_ROLES.has(normalizedRole)) {
    return true;
  }

  return false;
}

export function detectHighImpactAction(candidate: {
  tag: string;
  type?: string;
  text?: string;
  label?: string;
  accessibleName?: string;
  role?: string;
}): { blocked: boolean; reason?: string } {
  const combined = [candidate.accessibleName, candidate.label, candidate.text]
    .filter(Boolean)
    .join(' ');

  if (candidate.tag.toLowerCase() === 'button' && candidate.type?.toLowerCase() === 'submit') {
    if (/\b(pay|purchase|order|buy|delete|remove|submit\s*payment|send\s*money|transfer)\b/i.test(combined)) {
      return {
        blocked: true,
        reason: 'Sensitive or high-impact form submission is blocked.',
      };
    }
  }

  if (candidate.tag.toLowerCase() === 'input' && candidate.type?.toLowerCase() === 'submit') {
    return {
      blocked: true,
      reason: 'Automatic form submission via submit input is blocked.',
    };
  }

  for (const rule of HIGH_IMPACT_PATTERNS) {
    if (rule.pattern.test(combined)) {
      return { blocked: true, reason: rule.reason };
    }
  }

  return { blocked: false };
}

export function validateActionShape(action: unknown): action is AgentAction {
  if (!action || typeof action !== 'object') return false;
  const candidate = action as Record<string, unknown>;

  if (candidate.type === 'click') {
    return (
      typeof candidate.elementId === 'string' &&
      /^element_\d+$/.test(candidate.elementId) &&
      Object.keys(candidate).length === 2
    );
  }

  if (candidate.type === 'scroll') {
    return (
      (candidate.direction === 'up' || candidate.direction === 'down') &&
      Object.keys(candidate).length === 2
    );
  }

  if (candidate.type === 'navigate') {
    return typeof candidate.url === 'string' && Object.keys(candidate).length === 2;
  }

  return false;
}

export function isControlDisabled(el: Element): boolean {
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    if (el.disabled) return true;
  }
  return el.getAttribute('aria-disabled') === 'true';
}

export function validateRegisteredElementForClick(
  entry: RegisteredElementEntry | undefined,
  options: {
    expectedDocumentId: string;
    expectedTabId?: number;
    currentPageUrl: string;
  },
): {
  snapshot: ElementValidationSnapshot;
  code?:
    | 'STALE_DOCUMENT'
    | 'WRONG_TAB'
    | 'ELEMENT_NOT_FOUND'
    | 'ELEMENT_HIDDEN'
    | 'ELEMENT_DISABLED'
    | 'ELEMENT_CHANGED'
    | 'ELEMENT_NOT_ALLOWED'
    | 'HIGH_IMPACT_BLOCKED';
} {
  if (!entry) {
    return {
      code: 'ELEMENT_NOT_FOUND',
      snapshot: {
        elementId: 'unknown',
        documentId: options.expectedDocumentId,
        tag: 'unknown',
        isHighImpact: false,
        valid: false,
        rejectionReason: 'Element ID is not registered in the current document scan.',
      },
    };
  }

  if (entry.documentId !== options.expectedDocumentId || entry.pageUrl !== options.currentPageUrl) {
    return {
      code: 'STALE_DOCUMENT',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: entry.fingerprint.tag,
        role: entry.fingerprint.role,
        label: entry.fingerprint.label,
        isHighImpact: false,
        valid: false,
        rejectionReason: 'The page changed since the last scan. Please scan again.',
      },
    };
  }

  if (
    options.expectedTabId !== undefined &&
    entry.tabId !== undefined &&
    entry.tabId !== options.expectedTabId
  ) {
    return {
      code: 'WRONG_TAB',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: entry.fingerprint.tag,
        isHighImpact: false,
        valid: false,
        rejectionReason: 'Element ID does not belong to the currently active tab.',
      },
    };
  }

  const el = entry.element;
  if (!el.isConnected) {
    return {
      code: 'ELEMENT_NOT_FOUND',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: entry.fingerprint.tag,
        label: entry.fingerprint.label,
        isHighImpact: false,
        valid: false,
        rejectionReason: 'The target element is no longer in the DOM.',
      },
    };
  }

  if (!isElementVisible(el)) {
    return {
      code: 'ELEMENT_HIDDEN',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: entry.fingerprint.tag,
        label: entry.fingerprint.label,
        isHighImpact: false,
        valid: false,
        rejectionReason: 'The target element is no longer visible.',
      },
    };
  }

  if (isControlDisabled(el)) {
    return {
      code: 'ELEMENT_DISABLED',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: entry.fingerprint.tag,
        label: entry.fingerprint.label,
        isHighImpact: false,
        valid: false,
        rejectionReason: 'The target element is currently disabled.',
      },
    };
  }

  const liveFingerprint = computeElementIdentity(el);
  if (
    liveFingerprint.tag !== entry.fingerprint.tag ||
    liveFingerprint.type !== entry.fingerprint.type ||
    liveFingerprint.role !== entry.fingerprint.role ||
    liveFingerprint.href !== entry.fingerprint.href ||
    liveFingerprint.accessibleName !== entry.fingerprint.accessibleName
  ) {
    return {
      code: 'ELEMENT_CHANGED',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: liveFingerprint.tag,
        role: liveFingerprint.role,
        label: liveFingerprint.label,
        isHighImpact: false,
        valid: false,
        rejectionReason: 'The element identity changed after the scan. Please rescan before acting.',
      },
    };
  }

  if (!isApprovedClickElement(liveFingerprint.tag, liveFingerprint.role, liveFingerprint.type)) {
    return {
      code: 'ELEMENT_NOT_ALLOWED',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: liveFingerprint.tag,
        role: liveFingerprint.role,
        label: liveFingerprint.label,
        isHighImpact: false,
        valid: false,
        rejectionReason: `Clicking <${liveFingerprint.tag}${liveFingerprint.type ? ` type="${liveFingerprint.type}"` : ''}> is not permitted by the safe action policy.`,
      },
    };
  }

  const text =
    el instanceof HTMLElement && !(el instanceof HTMLInputElement)
      ? el.textContent?.replace(/\s+/g, ' ').trim().slice(0, 160) || undefined
      : undefined;

  const highImpact = detectHighImpactAction({
    tag: liveFingerprint.tag,
    type: liveFingerprint.type,
    role: liveFingerprint.role,
    label: liveFingerprint.label,
    accessibleName: liveFingerprint.accessibleName,
    text,
  });

  if (highImpact.blocked) {
    return {
      code: 'HIGH_IMPACT_BLOCKED',
      snapshot: {
        elementId: entry.elementId,
        documentId: entry.documentId,
        tag: liveFingerprint.tag,
        role: liveFingerprint.role,
        label: liveFingerprint.label,
        text,
        href: liveFingerprint.href,
        isHighImpact: true,
        highImpactReason: highImpact.reason,
        valid: false,
        rejectionReason: highImpact.reason,
      },
    };
  }

  return {
    snapshot: {
      elementId: entry.elementId,
      documentId: entry.documentId,
      tag: liveFingerprint.tag,
      role: liveFingerprint.role,
      label: liveFingerprint.label,
      text,
      href: liveFingerprint.href,
      isHighImpact: false,
      valid: true,
    },
  };
}
