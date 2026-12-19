import { executeValidatedAction, inspectClickTarget } from '../lib/browser/action-executor';
import {
  bindRegistryTabId,
  extractPageObservation,
  getCurrentDocumentId,
  invalidateElementRegistry,
} from '../lib/browser/extract';
import type {
  ContentScriptRequest,
  ContentScriptResponse,
} from '../lib/browser/messaging';
import { toSafeErrorMessage } from '../lib/browser/messaging';

declare global {
  interface Window {
    __PRIVYAGENT_CONTENT_REGISTERED__?: boolean;
  }
}

export default defineContentScript({
  // Runtime injection keeps manifest least-privilege (activeTab + scripting, no <all_urls>).
  registration: 'runtime',
  main() {
    if (window.__PRIVYAGENT_CONTENT_REGISTERED__) {
      return;
    }
    window.__PRIVYAGENT_CONTENT_REGISTERED__ = true;

    // Clear in-memory element mappings on document unload / navigation.
    const handleUnload = () => {
      invalidateElementRegistry();
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);

    browser.runtime.onMessage.addListener(
      (
        rawMessage: unknown,
        _sender,
        sendResponse: (response: ContentScriptResponse) => void,
      ) => {
        const message = rawMessage as ContentScriptRequest | undefined;
        if (!message || typeof message !== 'object' || !('type' in message)) {
          return false;
        }

        if (message.type === 'PING') {
          sendResponse({
            ok: true,
            kind: 'PING',
            documentId: getCurrentDocumentId(),
            url: window.location.href,
          });
          return false;
        }

        if (message.type === 'INVALIDATE_MAPPING') {
          invalidateElementRegistry();
          sendResponse({ ok: true, kind: 'INVALIDATE_MAPPING' });
          return false;
        }

        if (message.type === 'EXTRACT_PAGE') {
          void (async () => {
            try {
              const observation = await extractPageObservation({
                tabId: message.tabId,
              });
              bindRegistryTabId(observation.documentId, message.tabId);
              sendResponse({
                ok: true,
                kind: 'EXTRACT_PAGE',
                observation,
              });
            } catch (err) {
              // Never include raw page text or field values in error responses.
              sendResponse({
                ok: false,
                code: 'EXTRACTION_FAILED',
                error: toSafeErrorMessage(
                  err,
                  'Failed to extract structured observation from the active page.',
                ),
              });
            }
          })();
          return true;
        }

        if (message.type === 'VALIDATE_CLICK_TARGET') {
          try {
            const snapshot = inspectClickTarget(
              message.elementId,
              message.expectedDocumentId,
              message.expectedTabId,
            );
            sendResponse({
              ok: true,
              kind: 'VALIDATE_CLICK_TARGET',
              snapshot,
            });
          } catch (err) {
            sendResponse({
              ok: false,
              code: 'VALIDATION_FAILED',
              error: toSafeErrorMessage(
                err,
                'Failed to validate target element.',
              ),
            });
          }
          return false;
        }

        if (message.type === 'EXECUTE_ACTION') {
          try {
            const result = executeValidatedAction(message.action, {
              expectedDocumentId: message.expectedDocumentId,
              expectedTabId: message.expectedTabId,
            });
            sendResponse({
              ok: true,
              kind: 'EXECUTE_ACTION',
              result,
            });
          } catch (err) {
            sendResponse({
              ok: false,
              code: 'EXECUTION_FAILED',
              error: toSafeErrorMessage(
                err,
                'Failed to execute validated action.',
              ),
            });
          }
          return false;
        }

        return false;
      },
    );
  },
});
