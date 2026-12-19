import { validateActionShape, validateNavigationUrl } from '../lib/browser/action-validator';
import type { BackgroundResponse } from '../lib/browser/messaging';
import {
  isTabClosedError,
  isValidBackgroundRequest,
  MESSAGING_TIMEOUTS,
  MessagingTimeoutError,
  sendContentMessage,
  toSafeErrorMessage,
} from '../lib/browser/messaging';
import {
  ensureContentScriptInjected,
  getActiveTabInfo,
} from '../lib/browser/tab-manager';

export default defineBackground(() => {
  // Explicitly handle toolbar clicks so Chrome/Brave grants activeTab on every click
  // and opens the side panel without toggling it closed on a newly focused tab.
  if (browser.sidePanel?.setPanelBehavior) {
    browser.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: false })
      .catch(() => {
        // Ignore on browsers/versions that do not support setPanelBehavior.
      });
  }

  browser.action?.onClicked?.addListener((tab) => {
    if (browser.sidePanel?.open && typeof tab.windowId === 'number') {
      void browser.sidePanel.open({ windowId: tab.windowId }).catch(() => {
        if (typeof tab.id === 'number') {
          void browser.sidePanel.open({ tabId: tab.id }).catch(() => {});
        }
      });
    }
  });

  browser.runtime.onMessage.addListener(
    (
      rawMessage: unknown,
      sender,
      sendResponse: (response: BackgroundResponse) => void,
    ) => {
      // Defense-in-depth: accept runtime messages only from this extension itself.
      if (sender?.id && sender.id !== browser.runtime.id) {
        sendResponse({
          ok: false,
          code: 'UNAUTHORIZED_SENDER',
          error: 'Rejected runtime message from an unauthorized sender.',
        });
        return false;
      }

      if (!isValidBackgroundRequest(rawMessage)) {
        if (!rawMessage || typeof rawMessage !== 'object' || !('type' in rawMessage)) {
          return false;
        }
        sendResponse({
          ok: false,
          code: 'INVALID_MESSAGE',
          error: 'Rejected invalid or malformed extension message payload.',
        });
        return false;
      }

      const message = rawMessage;

      void (async () => {
        try {
          switch (message.type) {
            case 'GET_ACTIVE_TAB': {
              const tab = await getActiveTabInfo();
              if (!tab) {
                sendResponse({
                  ok: false,
                  code: 'NO_ACTIVE_TAB',
                  error: 'No active browser tab found.',
                });
                return;
              }
              sendResponse({ ok: true, kind: 'GET_ACTIVE_TAB', tab });
              return;
            }

            case 'SCAN_ACTIVE_TAB': {
              const tab = await getActiveTabInfo();
              if (!tab) {
                sendResponse({
                  ok: false,
                  code: 'NO_ACTIVE_TAB',
                  error: 'No active browser tab found to scan.',
                });
                return;
              }

              if (tab.restricted) {
                sendResponse({
                  ok: false,
                  code: tab.url ? 'RESTRICTED_PAGE' : 'PERMISSION_REQUIRED',
                  error:
                    tab.restrictionReason ??
                    'This page cannot be scanned by the extension.',
                });
                return;
              }

              const inject = await ensureContentScriptInjected(tab.tabId);
              if (!inject.ok) {
                sendResponse({
                  ok: false,
                  code: inject.code ?? 'INJECTION_FAILED',
                  error:
                    inject.error ??
                    'Could not attach the local page observer to the active tab.',
                });
                return;
              }

              const response = await sendContentMessage(
                tab.tabId,
                {
                  type: 'EXTRACT_PAGE',
                  tabId: tab.tabId,
                },
                MESSAGING_TIMEOUTS.SCAN_MS,
              );

              if (!response.ok || response.kind !== 'EXTRACT_PAGE') {
                sendResponse({
                  ok: false,
                  code: 'EXTRACTION_FAILED',
                  error: response.ok
                    ? 'Unexpected response from content script.'
                    : response.error,
                });
                return;
              }

              // Pass observation strictly in memory — never log or persist.
              sendResponse({
                ok: true,
                kind: 'SCAN_ACTIVE_TAB',
                tab,
                observation: response.observation,
              });
              return;
            }

            case 'VALIDATE_ACTION_ON_TAB': {
              if (!validateActionShape(message.action)) {
                sendResponse({
                  ok: true,
                  kind: 'VALIDATE_ACTION_ON_TAB',
                  valid: false,
                  rejectionReason: 'Unsupported or malformed action payload.',
                });
                return;
              }

              const activeTab = await getActiveTabInfo();
              if (!activeTab || activeTab.tabId !== message.tabId) {
                sendResponse({
                  ok: true,
                  kind: 'VALIDATE_ACTION_ON_TAB',
                  valid: false,
                  rejectionReason:
                    'The scanned tab is no longer active. Please switch back or rescan.',
                });
                return;
              }

              if (message.action.type === 'navigate') {
                const check = validateNavigationUrl(message.action.url);
                sendResponse({
                  ok: true,
                  kind: 'VALIDATE_ACTION_ON_TAB',
                  valid: check.valid,
                  rejectionReason: check.reason,
                });
                return;
              }

              if (message.action.type === 'scroll') {
                sendResponse({
                  ok: true,
                  kind: 'VALIDATE_ACTION_ON_TAB',
                  valid: true,
                });
                return;
              }

              const targetResp = await sendContentMessage(
                message.tabId,
                {
                  type: 'VALIDATE_CLICK_TARGET',
                  elementId: message.action.elementId,
                  expectedDocumentId: message.expectedDocumentId,
                  expectedTabId: message.tabId,
                },
                MESSAGING_TIMEOUTS.ACTION_MS,
              );

              if (!targetResp.ok || targetResp.kind !== 'VALIDATE_CLICK_TARGET') {
                sendResponse({
                  ok: true,
                  kind: 'VALIDATE_ACTION_ON_TAB',
                  valid: false,
                  rejectionReason: targetResp.ok
                    ? 'Unexpected validation response.'
                    : targetResp.error,
                });
                return;
              }

              sendResponse({
                ok: true,
                kind: 'VALIDATE_ACTION_ON_TAB',
                snapshot: targetResp.snapshot,
                valid: targetResp.snapshot.valid,
                rejectionReason: targetResp.snapshot.rejectionReason,
              });
              return;
            }

            case 'EXECUTE_ACTION_ON_TAB': {
              if (!validateActionShape(message.action)) {
                sendResponse({
                  ok: true,
                  kind: 'EXECUTE_ACTION_ON_TAB',
                  result: {
                    ok: false,
                    action: message.action,
                    summary: 'Action rejected due to invalid format.',
                    error: 'Unsupported action type or payload.',
                    code: 'EXECUTION_FAILED',
                  },
                });
                return;
              }

              const activeTab = await getActiveTabInfo();
              if (!activeTab || activeTab.tabId !== message.tabId) {
                sendResponse({
                  ok: true,
                  kind: 'EXECUTE_ACTION_ON_TAB',
                  result: {
                    ok: false,
                    action: message.action,
                    summary: 'Action rejected because scanned tab is no longer active.',
                    error: 'Switch back to the scanned tab and scan again.',
                    code: 'WRONG_TAB',
                  },
                });
                return;
              }

              if (message.action.type === 'navigate') {
                const check = validateNavigationUrl(message.action.url);
                if (!check.valid || !check.normalizedUrl) {
                  sendResponse({
                    ok: true,
                    kind: 'EXECUTE_ACTION_ON_TAB',
                    result: {
                      ok: false,
                      action: message.action,
                      summary: 'Navigation blocked by URL validator.',
                      error: check.reason ?? 'Unsafe URL scheme.',
                      code: 'UNSAFE_URL',
                    },
                  });
                  return;
                }

                await browser.tabs.update(activeTab.tabId, {
                  url: check.normalizedUrl,
                });
                sendResponse({
                  ok: true,
                  kind: 'EXECUTE_ACTION_ON_TAB',
                  result: {
                    ok: true,
                    action: message.action,
                    summary: `Navigated active tab to ${check.origin}.`,
                  },
                });
                return;
              }

              const execResp = await sendContentMessage(
                activeTab.tabId,
                {
                  type: 'EXECUTE_ACTION',
                  action: message.action,
                  expectedDocumentId: message.expectedDocumentId,
                  expectedTabId: activeTab.tabId,
                },
                MESSAGING_TIMEOUTS.ACTION_MS,
              );

              if (!execResp.ok || execResp.kind !== 'EXECUTE_ACTION') {
                sendResponse({
                  ok: false,
                  code: 'ACTION_FAILED',
                  error: execResp.ok
                    ? 'Unexpected execution response from content script.'
                    : execResp.error,
                });
                return;
              }

              sendResponse({
                ok: true,
                kind: 'EXECUTE_ACTION_ON_TAB',
                result: execResp.result,
              });
              return;
            }

            case 'INVALIDATE_TAB_MAPPING': {
              try {
                await sendContentMessage(message.tabId, {
                  type: 'INVALIDATE_MAPPING',
                });
              } catch {
                // Tab may not have content script loaded.
              }
              sendResponse({ ok: true, kind: 'INVALIDATE_TAB_MAPPING' });
              return;
            }

            default:
              sendResponse({
                ok: false,
                code: 'UNKNOWN_MESSAGE',
                error: 'Unknown extension message type.',
              });
          }
        } catch (err) {
          if (err instanceof MessagingTimeoutError) {
            sendResponse({
              ok: false,
              code: 'TIMEOUT',
              error: err.message,
            });
            return;
          }
          if (isTabClosedError(err)) {
            sendResponse({
              ok: false,
              code: 'TAB_CLOSED',
              error: 'The active tab was closed or replaced before the request completed.',
            });
            return;
          }
          sendResponse({
            ok: false,
            code: 'CONTENT_UNREACHABLE',
            error: toSafeErrorMessage(
              err,
              'Could not communicate with the active tab.',
            ),
          });
        }
      })();

      return true;
    },
  );
});
