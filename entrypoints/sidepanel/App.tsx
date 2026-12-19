import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionApproval } from '../../components/ActionApproval';
import { ActivityLog } from '../../components/ActivityLog';
import { AgentChat, type ChatMessage } from '../../components/AgentChat';
import { AppHeader, type ActiveView } from '../../components/AppHeader';
import { DetectionResults } from '../../components/DetectionResults';
import { PrivacyStatus } from '../../components/PrivacyStatus';
import { SanitizedPreview } from '../../components/SanitizedPreview';
import { ScanButton } from '../../components/ScanButton';
import { SettingsView } from '../../components/SettingsView';
import type {
  ActiveTabInfo,
  ActivityEventType,
  ActivityLogEntry,
  AgentAction,
  ElementValidationSnapshot,
  ExtractionStats,
  PrivacyResult,
  WorkflowState,
} from '../../lib/browser/contracts';
import {
  redactSensitiveMetadata,
  sendBackgroundMessage,
  toSafeErrorMessage,
} from '../../lib/browser/messaging';
import {
  getPrivacyEngineStatus,
  sanitizePageObservation,
  sendSanitizedTask,
  VISUAL_PERCEPTION_BOUNDARY,
} from '../../lib/browser/privacy-bridge';
import {
  clearAllCanaryValues,
  clearCanaryValues,
  hasEgressAuthToken,
  setEgressAuthToken,
} from '../../lib/privacy';

interface ScanMeta {
  tabId: number;
  documentId: string;
  capturedAt: string;
  truncated: boolean;
  truncationReasons: string[];
  stats: ExtractionStats;
}

interface PendingActionState {
  action: AgentAction;
  explanation?: string;
  validation: ElementValidationSnapshot | null;
  validationError: string | null;
}

function createLogEntry(
  type: ActivityEventType,
  summary: string,
  detail?: string,
  code?: string,
): ActivityLogEntry {
  return {
    id: `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    type,
    code,
    summary,
    detail: detail ? redactSensitiveMetadata(detail) : undefined,
  };
}

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('agent');
  const [activeTab, setActiveTab] = useState<ActiveTabInfo | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanMeta, setScanMeta] = useState<ScanMeta | null>(null);

  const [privacyResult, setPrivacyResult] = useState<PrivacyResult | null>(null);

  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentErrorRequestId, setAgentErrorRequestId] = useState<string | null>(null);
  const [lastFailedTask, setLastFailedTask] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [pendingAction, setPendingAction] = useState<PendingActionState | null>(null);
  const [executingAction, setExecutingAction] = useState(false);
  const [workflowState, setWorkflowState] = useState<WorkflowState>('idle');
  const [backendPaired, setBackendPaired] = useState<boolean>(() => hasEgressAuthToken());

  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);

  // In-memory tracker for clearing obsolete canary buckets on rescan, navigation, or tab close.
  const activeCanaryRef = useRef<{ documentId: string; tabId: number; url?: string } | null>(null);

  const engineStatus = getPrivacyEngineStatus();

  const appendLog = useCallback(
    (type: ActivityEventType, summary: string, detail?: string, code?: string) => {
      setActivityLog((prev) =>
        [createLogEntry(type, summary, detail, code), ...prev].slice(0, 40),
      );
    },
    [],
  );

  const refreshActiveTab = useCallback(async () => {
    try {
      const response = await sendBackgroundMessage({ type: 'GET_ACTIVE_TAB' });
      if (response.ok && response.kind === 'GET_ACTIVE_TAB') {
        setActiveTab(response.tab);
      } else {
        setActiveTab(null);
      }
    } catch {
      setActiveTab(null);
    }
  }, []);

  const clearActiveCanary = useCallback(() => {
    const prev = activeCanaryRef.current;
    if (prev) {
      clearCanaryValues(prev.documentId);
      activeCanaryRef.current = null;
    }
  }, []);

  useEffect(() => {
    void refreshActiveTab();

    const handleTabActivated = () => {
      void refreshActiveTab();
    };
    const handleTabUpdated = (
      tabId: number,
      changeInfo: { status?: string; url?: string },
    ) => {
      const active = activeCanaryRef.current;
      if (
        active &&
        active.tabId === tabId &&
        (changeInfo.status === 'loading' ||
          (changeInfo.url && changeInfo.url !== active.url))
      ) {
        clearActiveCanary();
        setScanMeta(null);
        setPrivacyResult(null);
        setMessages([]);
        setPendingAction(null);
        setWorkflowState('idle');
      }
      if (changeInfo.status === 'complete' || changeInfo.url) {
        void refreshActiveTab();
      }
    };
    const handleTabRemoved = (tabId: number) => {
      if (activeCanaryRef.current?.tabId === tabId) {
        clearActiveCanary();
        setScanMeta(null);
        setPrivacyResult(null);
        setMessages([]);
        setPendingAction(null);
        setWorkflowState('idle');
      }
    };

    browser.tabs?.onActivated?.addListener(handleTabActivated);
    browser.tabs?.onUpdated?.addListener(handleTabUpdated);
    browser.tabs?.onRemoved?.addListener(handleTabRemoved);

    return () => {
      browser.tabs?.onActivated?.removeListener(handleTabActivated);
      browser.tabs?.onUpdated?.removeListener(handleTabUpdated);
      browser.tabs?.onRemoved?.removeListener(handleTabRemoved);
      clearAllCanaryValues();
    };
  }, [clearActiveCanary, refreshActiveTab]);

  const handleSavePairingToken = useCallback(
    (token: string) => {
      setEgressAuthToken(token);
      setBackendPaired(hasEgressAuthToken());
      appendLog(
        'privacy_sanitized',
        'Backend pairing token saved in memory',
        'Token is masked and never stored persistently.',
        'BACKEND_PAIRED',
      );
    },
    [appendLog],
  );

  const handleClearPairingToken = useCallback(() => {
    setEgressAuthToken(undefined);
    setBackendPaired(false);
    appendLog(
      'privacy_pending',
      'Backend pairing token removed from memory',
      undefined,
      'BACKEND_UNPAIRED',
    );
  }, [appendLog]);

  const handleScan = useCallback(async () => {
    // Invalidate previous document's canary values before starting a fresh scan.
    clearActiveCanary();
    setScanning(true);
    setScanError(null);
    setPrivacyResult(null);
    setMessages([]);
    setAgentError(null);
    setAgentErrorRequestId(null);
    setLastFailedTask(null);
    setPendingAction(null);
    setWorkflowState('scanning');

    appendLog('scan_started', 'Local page scan started');

    try {
      const response = await sendBackgroundMessage({ type: 'SCAN_ACTIVE_TAB' });

      if (!response.ok || response.kind !== 'SCAN_ACTIVE_TAB') {
        const message = response.ok
          ? 'Unexpected scan response from extension background.'
          : response.error;
        const code = response.ok ? 'EXTRACTION_FAILED' : response.code;
        setScanError(message);
        setWorkflowState('error');
        appendLog('scan_failed', 'Page scan failed', message, code);
        return;
      }

      const { tab, observation } = response;
      setActiveTab(tab);
      setWorkflowState('extraction_complete');

      // Retain ONLY safe numeric/structural metadata in React state — never RawObservation.
      setScanMeta({
        tabId: tab.tabId,
        documentId: observation.documentId,
        capturedAt: observation.capturedAt,
        truncated: observation.truncated,
        truncationReasons: observation.truncationReasons,
        stats: observation.stats,
      });

      appendLog(
        'scan_completed',
        'Local DOM extraction completed',
        `${observation.stats.interactiveCount} elements, ${observation.stats.excludedSensitiveFieldCount} sensitive fields excluded.`,
      );

      if (observation.truncated) {
        appendLog(
          'scan_truncated',
          'Observation truncated at safety limits',
          observation.truncationReasons.join(' '),
        );
      }

      // Pass transient RawObservation directly into the privacy engine boundary.
      setWorkflowState('sanitising');
      const result = await sanitizePageObservation(observation);
      setPrivacyResult(result);

      if (result.status === 'sanitized' && result.gatewayVerified) {
        activeCanaryRef.current = {
          documentId: observation.documentId,
          tabId: tab.tabId,
          url: tab.url,
        };
      } else {
        clearCanaryValues(observation.documentId);
      }

      if (result.status === 'integration_pending') {
        setWorkflowState('integration_pending');
        appendLog(
          'privacy_pending',
          'Privacy engine not connected',
          'Raw observation stayed in memory and was discarded.',
          'INTEGRATION_PENDING',
        );
      } else if (result.status === 'blocked') {
        setWorkflowState('blocked');
        appendLog(
          'privacy_blocked',
          'Privacy check blocked outbound request',
          result.blockedCategories.length > 0
            ? `Categories: ${result.blockedCategories.join(', ')}`
            : result.reason,
          'PRIVACY_BLOCKED',
        );
      } else {
        setWorkflowState(result.gatewayVerified ? 'sanitised' : 'blocked');
        const totalDetections = result.detections.reduce(
          (sum, item) => sum + item.count,
          0,
        );
        if (totalDetections > 0) {
          const categories = result.detections.map((d) => `${d.category}: ${d.count}`);
          appendLog(
            'detections_found',
            'Sensitive categories redacted locally',
            categories.join(', '),
          );
        }
        appendLog(
          result.gatewayVerified ? 'privacy_sanitized' : 'privacy_blocked',
          result.gatewayVerified
            ? 'Privacy verification passed'
            : 'Verification incomplete',
        );
      }
    } catch (err) {
      const safeErr = toSafeErrorMessage(err, 'Unable to scan the active webpage.');
      setScanError(safeErr);
      setWorkflowState('error');
      appendLog('scan_failed', 'Page scan encountered an error', safeErr);
    } finally {
      setScanning(false);
    }
  }, [appendLog, clearActiveCanary]);

  const hasVerifiedScan =
    engineStatus.mode === 'connected' &&
    privacyResult?.status === 'sanitized' &&
    privacyResult.gatewayVerified === true;

  const isAgentEnabled = hasVerifiedScan;

  const agentDisabledReason = isAgentEnabled
    ? null
    : engineStatus.mode === 'pending'
      ? 'Privacy engine is not connected yet.'
      : privacyResult?.status === 'blocked'
        ? 'Privacy check blocked this page observation.'
        : 'Scan the current page on Overview and complete privacy verification to unlock.';

  const detectionTotal =
    privacyResult && privacyResult.status !== 'integration_pending'
      ? privacyResult.detections.reduce((sum, item) => sum + item.count, 0)
      : null;

  const handleSubmitTask = useCallback(
    async (task: string) => {
      if (!privacyResult || !scanMeta) return;
      setAgentLoading(true);
      setAgentError(null);
      setAgentErrorRequestId(null);
      setLastFailedTask(null);
      setPendingAction(null);
      setWorkflowState('ai_processing');

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        text: task,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      appendLog('agent_request_sent', 'Sanitised request sent to backend');

      try {
        const response = await sendSanitizedTask(task, privacyResult);
        const assistantMsg: ChatMessage = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: response.message,
          timestamp: new Date().toISOString(),
          modelLabel: response.modelLabel,
        };
        setMessages((prev) => [...prev, assistantMsg]);
        appendLog('agent_response_received', 'AI response received');

        if (response.proposedAction) {
          setWorkflowState('action_proposed');
          const validationResp = await sendBackgroundMessage({
            type: 'VALIDATE_ACTION_ON_TAB',
            tabId: scanMeta.tabId,
            expectedDocumentId: scanMeta.documentId,
            action: response.proposedAction,
          });

          if (validationResp.ok && validationResp.kind === 'VALIDATE_ACTION_ON_TAB') {
            setWorkflowState(validationResp.valid ? 'action_proposed' : 'blocked');
            setPendingAction({
              action: response.proposedAction,
              explanation: response.actionExplanation,
              validation: validationResp.snapshot ?? null,
              validationError: validationResp.valid
                ? null
                : validationResp.rejectionReason ?? 'Action failed local safety validation.',
            });
            appendLog(
              validationResp.valid ? 'action_proposed' : 'action_blocked',
              validationResp.valid
                ? `Proposed ${response.proposedAction.type} action awaiting approval`
                : `Proposed ${response.proposedAction.type} action blocked`,
              validationResp.rejectionReason,
              validationResp.valid
                ? 'ACTION_PROPOSED'
                : validationResp.snapshot?.isHighImpact
                  ? 'HIGH_IMPACT_BLOCKED'
                  : 'ACTION_BLOCKED',
            );
          } else {
            setWorkflowState('error');
            setPendingAction({
              action: response.proposedAction,
              explanation: response.actionExplanation,
              validation: null,
              validationError: validationResp.ok
                ? 'Unexpected validation response.'
                : validationResp.error,
            });
          }
        } else {
          setWorkflowState('sanitised');
        }
      } catch (err) {
        const safeErr = toSafeErrorMessage(err, 'AI request failed.');
        const reqMatch = /\b(req_[a-zA-Z0-9-]+)\b/.exec(safeErr);
        setAgentError(safeErr);
        setAgentErrorRequestId(reqMatch?.[1] ?? null);
        setLastFailedTask(task);
        setWorkflowState('error');
        appendLog('agent_error', 'AI request failed', safeErr);
      } finally {
        setAgentLoading(false);
      }
    },
    [appendLog, privacyResult, scanMeta],
  );

  const handleApproveAction = useCallback(async () => {
    if (!pendingAction || !scanMeta) return;
    setExecutingAction(true);
    appendLog('action_approved', `Approved ${pendingAction.action.type} action`);

    try {
      const response = await sendBackgroundMessage({
        type: 'EXECUTE_ACTION_ON_TAB',
        tabId: scanMeta.tabId,
        expectedDocumentId: scanMeta.documentId,
        action: pendingAction.action,
      });

      if (response.ok && response.kind === 'EXECUTE_ACTION_ON_TAB') {
        if (response.result.ok) {
          appendLog('action_executed', response.result.summary);
          setPendingAction(null);
          setWorkflowState('action_completed');
        } else {
          setWorkflowState('blocked');
          appendLog(
            'action_blocked',
            response.result.summary,
            response.result.error,
            response.result.code ?? 'ACTION_BLOCKED',
          );
          setPendingAction((prev) =>
            prev
              ? {
                  ...prev,
                  validationError:
                    response.result.error ?? response.result.summary,
                }
              : null,
          );
        }
      } else {
        const errText = response.ok ? 'Unexpected action response.' : response.error;
        setWorkflowState('error');
        appendLog('action_blocked', 'Action execution failed', errText);
        setPendingAction((prev) =>
          prev ? { ...prev, validationError: errText } : null,
        );
      }
    } catch (err) {
      const safeErr = toSafeErrorMessage(err, 'Action execution failed.');
      setWorkflowState('error');
      appendLog('action_blocked', 'Action execution failed', safeErr);
      setPendingAction((prev) =>
        prev ? { ...prev, validationError: safeErr } : null,
      );
    } finally {
      setExecutingAction(false);
    }
  }, [appendLog, pendingAction, scanMeta]);

  const handleRejectAction = useCallback(() => {
    if (!pendingAction) return;
    appendLog('action_rejected', `Dismissed ${pendingAction.action.type} action`);
    setPendingAction(null);
    setWorkflowState(isAgentEnabled ? 'sanitised' : 'idle');
  }, [appendLog, isAgentEnabled, pendingAction]);

  const handleRetryLastTask = useCallback(() => {
    if (!lastFailedTask || agentLoading) return;
    void handleSubmitTask(lastFailedTask);
  }, [agentLoading, handleSubmitTask, lastFailedTask]);

  return (
    <div className="ak-shell">
      <AppHeader
        activeView={activeView}
        workflowState={workflowState}
        backendPaired={backendPaired}
        hasPendingAction={pendingAction !== null}
        onSelectView={setActiveView}
      />

      {activeView === 'overview' && (
        <main className="ak-main">
          <ScanButton
            activeTab={activeTab}
            scanning={scanning}
            disabled={activeTab?.restricted === true}
            error={
              scanError ??
              (activeTab?.restricted
                ? activeTab.restrictionReason ?? 'This page cannot be scanned.'
                : null)
            }
            lastScanAt={scanMeta?.capturedAt ?? null}
            truncated={scanMeta?.truncated ?? false}
            truncationReasons={scanMeta?.truncationReasons ?? []}
            stats={scanMeta?.stats ?? null}
            detectionTotal={detectionTotal}
            onScan={() => void handleScan()}
          />

          <PrivacyStatus
            engineMode={engineStatus.mode}
            privacyResult={privacyResult}
            workflowState={workflowState}
            hasScan={scanMeta !== null}
            backendPaired={backendPaired}
            onOpenSettings={() => setActiveView('settings')}
          />

          <DetectionResults privacyResult={privacyResult} />

          <SanitizedPreview privacyResult={privacyResult} />
        </main>
      )}

      {activeView === 'agent' && (
        <AgentChat
          enabled={isAgentEnabled}
          backendPaired={backendPaired}
          hasVerifiedScan={hasVerifiedScan}
          workflowState={workflowState}
          disabledReason={agentDisabledReason}
          loading={agentLoading}
          error={agentError}
          errorRequestId={agentErrorRequestId}
          lastFailedTask={lastFailedTask}
          messages={messages}
          approvalSlot={
            pendingAction ? (
              <ActionApproval
                action={pendingAction.action}
                explanation={pendingAction.explanation}
                validation={pendingAction.validation}
                validationError={pendingAction.validationError}
                executing={executingAction}
                onApprove={() => void handleApproveAction()}
                onReject={handleRejectAction}
              />
            ) : undefined
          }
          onSubmitTask={(task) => void handleSubmitTask(task)}
          onRetryLastTask={handleRetryLastTask}
          onGoToOverview={() => setActiveView('overview')}
          onOpenSettings={() => setActiveView('settings')}
        />
      )}

      {activeView === 'activity' && (
        <main className="ak-main">
          <ActivityLog entries={activityLog} />
        </main>
      )}

      {activeView === 'settings' && (
        <SettingsView
          backendPaired={backendPaired}
          visualBoundary={VISUAL_PERCEPTION_BOUNDARY}
          onSavePairingToken={handleSavePairingToken}
          onClearPairingToken={handleClearPairingToken}
        />
      )}
    </div>
  );
}
