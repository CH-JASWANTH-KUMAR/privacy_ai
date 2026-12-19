import type {
  ActionExecutionResult,
  ActiveTabInfo,
  AgentAction,
  ElementValidationSnapshot,
  RawObservation,
} from './contracts';
import { validateActionShape } from './action-validator';

/**
 * Runtime message protocol between Side Panel <-> Background <-> Content Script.
 * RawObservation passes transiently in memory only — never logged or persisted.
 */

export const MESSAGING_TIMEOUTS = {
  PING_MS: 2_000,
  SCAN_MS: 10_000,
  ACTION_MS: 5_000,
} as const;

export type ContentScriptRequest =
  | { type: 'PING' }
  | { type: 'EXTRACT_PAGE'; tabId: number }
  | {
      type: 'VALIDATE_CLICK_TARGET';
      elementId: string;
      expectedDocumentId: string;
      expectedTabId: number;
    }
  | {
      type: 'EXECUTE_ACTION';
      action: AgentAction;
      expectedDocumentId: string;
      expectedTabId: number;
    }
  | { type: 'INVALIDATE_MAPPING' };

export type ContentScriptResponse =
  | { ok: true; kind: 'PING'; documentId: string | null; url: string }
  | { ok: true; kind: 'EXTRACT_PAGE'; observation: RawObservation }
  | {
      ok: true;
      kind: 'VALIDATE_CLICK_TARGET';
      snapshot: ElementValidationSnapshot;
    }
  | { ok: true; kind: 'EXECUTE_ACTION'; result: ActionExecutionResult }
  | { ok: true; kind: 'INVALIDATE_MAPPING' }
  | { ok: false; error: string; code: string };

export type BackgroundErrorCode =
  | 'NO_ACTIVE_TAB'
  | 'TAB_CLOSED'
  | 'TIMEOUT'
  | 'RESTRICTED_PAGE'
  | 'PERMISSION_REQUIRED'
  | 'INJECTION_FAILED'
  | 'CONTENT_UNREACHABLE'
  | 'EXTRACTION_FAILED'
  | 'ACTION_FAILED'
  | 'UNAUTHORIZED_SENDER'
  | 'INVALID_MESSAGE'
  | 'UNKNOWN_MESSAGE';

export type BackgroundRequest =
  | { type: 'GET_ACTIVE_TAB' }
  | { type: 'SCAN_ACTIVE_TAB' }
  | {
      type: 'VALIDATE_ACTION_ON_TAB';
      tabId: number;
      expectedDocumentId: string;
      action: AgentAction;
    }
  | {
      type: 'EXECUTE_ACTION_ON_TAB';
      tabId: number;
      expectedDocumentId: string;
      action: AgentAction;
    }
  | { type: 'INVALIDATE_TAB_MAPPING'; tabId: number };

export type BackgroundResponse =
  | { ok: true; kind: 'GET_ACTIVE_TAB'; tab: ActiveTabInfo }
  | {
      ok: true;
      kind: 'SCAN_ACTIVE_TAB';
      tab: ActiveTabInfo;
      observation: RawObservation;
    }
  | {
      ok: true;
      kind: 'VALIDATE_ACTION_ON_TAB';
      snapshot?: ElementValidationSnapshot;
      valid: boolean;
      rejectionReason?: string;
    }
  | {
      ok: true;
      kind: 'EXECUTE_ACTION_ON_TAB';
      result: ActionExecutionResult;
    }
  | { ok: true; kind: 'INVALIDATE_TAB_MAPPING' }
  | {
      ok: false;
      error: string;
      code: BackgroundErrorCode;
    };

export class MessagingTimeoutError extends Error {
  readonly code = 'TIMEOUT';

  constructor(message: string) {
    super(message);
    this.name = 'MessagingTimeoutError';
  }
}

export function isValidDocumentId(value: unknown): value is string {
  return typeof value === 'string' && /^doc_[a-zA-Z0-9_-]{4,64}$/.test(value);
}

export function isValidTabId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function isValidBackgroundRequest(value: unknown): value is BackgroundRequest {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Record<string, unknown>;

  switch (msg.type) {
    case 'GET_ACTIVE_TAB':
    case 'SCAN_ACTIVE_TAB':
      return Object.keys(msg).length === 1;
    case 'INVALIDATE_TAB_MAPPING':
      return isValidTabId(msg.tabId) && Object.keys(msg).length === 2;
    case 'VALIDATE_ACTION_ON_TAB':
    case 'EXECUTE_ACTION_ON_TAB':
      return (
        isValidTabId(msg.tabId) &&
        isValidDocumentId(msg.expectedDocumentId) &&
        validateActionShape(msg.action) &&
        Object.keys(msg).length === 4
      );
    default:
      return false;
  }
}

export function isValidContentRequest(value: unknown): value is ContentScriptRequest {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Record<string, unknown>;

  switch (msg.type) {
    case 'PING':
    case 'INVALIDATE_MAPPING':
      return Object.keys(msg).length === 1;
    case 'EXTRACT_PAGE':
      return isValidTabId(msg.tabId) && Object.keys(msg).length === 2;
    case 'VALIDATE_CLICK_TARGET':
      return (
        typeof msg.elementId === 'string' &&
        /^element_\d+$/.test(msg.elementId) &&
        isValidDocumentId(msg.expectedDocumentId) &&
        isValidTabId(msg.expectedTabId) &&
        Object.keys(msg).length === 4
      );
    case 'EXECUTE_ACTION':
      return (
        validateActionShape(msg.action) &&
        isValidDocumentId(msg.expectedDocumentId) &&
        isValidTabId(msg.expectedTabId) &&
        Object.keys(msg).length === 4
      );
    default:
      return false;
  }
}

/**
 * Strips URL query strings, fragments, embedded credentials, and email-like strings
 * so errors and activity-log metadata cannot accidentally leak sensitive values.
 */
export function redactSensitiveMetadata(input: string): string {
  return input
    .replace(/(https?:\/\/)[^/@\s]+@/gi, '$1[credentials-redacted]@')
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1[params-redacted]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email-redacted]')
    .replace(/\b\d{10,16}\b/g, '[number-redacted]');
}

/**
 * Produces a short, safe error message without echoing URL query parameters,
 * credentials, email-like strings, or arbitrary webpage data.
 */
export function toSafeErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    const cleaned = redactSensitiveMetadata(err.message.replace(/\s+/g, ' ').trim());
    if (cleaned.length > 0 && cleaned.length <= 200) {
      return cleaned;
    }
  }
  return fallback;
}

export function isPermissionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('cannot access') ||
    msg.includes('permission') ||
    msg.includes('missing host') ||
    msg.includes('active tab') ||
    msg.includes('extensions gallery') ||
    msg.includes('chrome web store')
  );
}

export function isTabClosedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('no tab with id') ||
    msg.includes('tab was closed') ||
    msg.includes('tab not found') ||
    msg.includes('receiving end does not exist') ||
    msg.includes('message port closed') ||
    msg.includes('frame with id')
  );
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new MessagingTimeoutError(message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function sendBackgroundMessage<T extends BackgroundResponse>(
  message: BackgroundRequest,
  timeoutMs: number = MESSAGING_TIMEOUTS.SCAN_MS,
): Promise<T> {
  return (await withTimeout(
    browser.runtime.sendMessage(message),
    timeoutMs,
    'Extension background request timed out. Please try again.',
  )) as T;
}

export async function sendContentMessage(
  tabId: number,
  message: ContentScriptRequest,
  timeoutMs: number = MESSAGING_TIMEOUTS.SCAN_MS,
): Promise<ContentScriptResponse> {
  return (await withTimeout(
    browser.tabs.sendMessage(tabId, message),
    timeoutMs,
    'Timed out waiting for the active tab to respond.',
  )) as ContentScriptResponse;
}
