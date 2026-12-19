import type {
  ActionExecutionResult,
  ActiveTabInfo,
  AgentAction,
  ElementValidationSnapshot,
  RawObservation,
} from './contracts';

/**
 * Runtime message protocol between Side Panel <-> Background <-> Content Script.
 * RawObservation passes transiently in memory only — never logged or persisted.
 */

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
      code:
        | 'NO_ACTIVE_TAB'
        | 'RESTRICTED_PAGE'
        | 'PERMISSION_REQUIRED'
        | 'INJECTION_FAILED'
        | 'CONTENT_UNREACHABLE'
        | 'EXTRACTION_FAILED'
        | 'ACTION_FAILED'
        | 'UNKNOWN_MESSAGE';
    };

/**
 * Produces a short, safe error message without echoing arbitrary webpage data.
 */
export function toSafeErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    const cleaned = err.message.replace(/\s+/g, ' ').trim();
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

export async function sendBackgroundMessage<T extends BackgroundResponse>(
  message: BackgroundRequest,
): Promise<T> {
  return (await browser.runtime.sendMessage(message)) as T;
}

export async function sendContentMessage(
  tabId: number,
  message: ContentScriptRequest,
): Promise<ContentScriptResponse> {
  return (await browser.tabs.sendMessage(tabId, message)) as ContentScriptResponse;
}
