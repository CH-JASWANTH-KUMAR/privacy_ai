import type {
  ExtractionStats,
  PrivacyDetection,
  PrivacyEngineMode,
  PrivacyResult,
  WorkflowState,
} from './contracts';

export type PipelineStageState =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'not_attempted'
  | 'disabled';

export interface PipelineStage {
  id:
    | 'local_extraction'
    | 'pii_detection'
    | 'sanitisation'
    | 'egress_validation'
    | 'backend_auth'
    | 'ai_response'
    | 'visual_privacy';
  label: string;
  state: PipelineStageState;
  detail: string;
}

export interface EgressEvidenceRecord {
  id: string;
  timestamp: string;
  requestId: string | null;
  outcome: 'success' | 'blocked' | 'error';
  httpStatus: number | null;
  sanitizedPayloadBytes: number | null;
  retryCount: number | null;
  summary: string;
}

export interface AuditScanMetadata {
  pageTitle: string;
  pageOrigin: string | null;
  capturedAt: string;
  truncated: boolean;
  stats: ExtractionStats;
  scanDurationMs: number | null;
  sanitizedPayloadBytes: number | null;
}

export interface DetectionBreakdownItem {
  key: string;
  label: string;
  placeholderPrefix: string | null;
  count: number | null;
}

export const AUDIT_LIMITATIONS: readonly string[] = [
  'PII detection relies on local regex heuristics and Luhn checks; names, addresses, dates of birth, and non-Luhn test cards are not guaranteed to be detected.',
  'Absence of blocked requests does not prove zero privacy leakage.',
  'Visual privacy processing (screenshot capture, face detection, OCR redaction) remains disabled until bundled local models are validated.',
  'This report contains metadata only and excludes raw webpage content, form values, screenshots, API keys, and pairing tokens.',
];

const STANDARD_CATEGORIES: Array<{
  key: string;
  label: string;
  placeholderPrefix: string | null;
  match: (d: PrivacyDetection) => boolean;
}> = [
  {
    key: 'email',
    label: 'Email',
    placeholderPrefix: 'EMAIL',
    match: (d) => d.placeholderPrefix === 'EMAIL' || d.category === 'email',
  },
  {
    key: 'phone',
    label: 'Phone',
    placeholderPrefix: 'PHONE',
    match: (d) => d.placeholderPrefix === 'PHONE' || d.category === 'phone',
  },
  {
    key: 'pan',
    label: 'PAN',
    placeholderPrefix: 'PAN',
    match: (d) => d.placeholderPrefix === 'PAN' || /pan/i.test(d.label ?? ''),
  },
  {
    key: 'aadhaar',
    label: 'Aadhaar-shaped ID',
    placeholderPrefix: 'AADHAAR',
    match: (d) => d.placeholderPrefix === 'AADHAAR' || /aadhaar/i.test(d.label ?? ''),
  },
  {
    key: 'card',
    label: 'Payment cards',
    placeholderPrefix: 'CARD',
    match: (d) => d.placeholderPrefix === 'CARD' || /card/i.test(d.label ?? ''),
  },
  {
    key: 'upi',
    label: 'UPI',
    placeholderPrefix: 'UPI',
    match: (d) => d.placeholderPrefix === 'UPI' || /upi/i.test(d.label ?? ''),
  },
  {
    key: 'ifsc',
    label: 'IFSC',
    placeholderPrefix: 'IFSC',
    match: (d) => d.placeholderPrefix === 'IFSC' || /ifsc/i.test(d.label ?? ''),
  },
  {
    key: 'sensitive_field',
    label: 'Other sensitive fields',
    placeholderPrefix: 'REDACTED',
    match: (d) => d.category === 'sensitive_field' || d.placeholderPrefix === 'REDACTED',
  },
];

export function buildDetectionBreakdown(
  privacyResult: PrivacyResult | null,
): DetectionBreakdownItem[] {
  const hasRealDetections =
    privacyResult !== null && privacyResult.status !== 'integration_pending';

  if (!hasRealDetections) {
    return STANDARD_CATEGORIES.map((cat) => ({
      key: cat.key,
      label: cat.label,
      placeholderPrefix: cat.placeholderPrefix,
      count: null,
    }));
  }

  const matchedIndexes = new Set<number>();
  const rows: DetectionBreakdownItem[] = STANDARD_CATEGORIES.map((cat) => {
    let total = 0;
    privacyResult.detections.forEach((det, idx) => {
      if (!matchedIndexes.has(idx) && cat.match(det)) {
        total += det.count;
        matchedIndexes.add(idx);
      }
    });
    return {
      key: cat.key,
      label: cat.label,
      placeholderPrefix: cat.placeholderPrefix,
      count: total,
    };
  });

  let otherTotal = 0;
  privacyResult.detections.forEach((det, idx) => {
    if (!matchedIndexes.has(idx)) {
      otherTotal += det.count;
    }
  });
  if (otherTotal > 0) {
    rows.push({
      key: 'other',
      label: 'Other identifiers',
      placeholderPrefix: null,
      count: otherTotal,
    });
  }

  return rows;
}

export function derivePipelineStages(params: {
  scanMeta: AuditScanMetadata | null;
  engineMode: PrivacyEngineMode;
  privacyResult: PrivacyResult | null;
  workflowState: WorkflowState;
  backendPaired: boolean;
  egressHistory: EgressEvidenceRecord[];
}): PipelineStage[] {
  const { scanMeta, engineMode, privacyResult, workflowState, backendPaired, egressHistory } =
    params;

  const hasScan = scanMeta !== null;
  const scanFailed = !hasScan && workflowState === 'error';
  const latestEgress = egressHistory[0] ?? null;

  const localExtraction: PipelineStage = {
    id: 'local_extraction',
    label: 'Local extraction',
    state: scanFailed ? 'failed' : hasScan ? 'passed' : 'not_attempted',
    detail: scanFailed
      ? 'Page extraction failed.'
      : hasScan
        ? `${scanMeta.stats.interactiveCount} elements observed; ${scanMeta.stats.excludedSensitiveFieldCount} sensitive fields excluded.`
        : 'No page scanned yet.',
  };

  let piiState: PipelineStageState = 'not_attempted';
  let piiDetail = 'Waiting for local scan.';
  if (scanFailed) {
    piiState = 'skipped';
    piiDetail = 'Skipped because extraction failed.';
  } else if (hasScan && (engineMode === 'pending' || privacyResult?.status === 'integration_pending')) {
    piiState = 'skipped';
    piiDetail = 'Privacy engine not connected.';
  } else if (privacyResult?.status === 'sanitized' || privacyResult?.status === 'blocked') {
    piiState = 'passed';
    const total = privacyResult.detections.reduce((sum, d) => sum + d.count, 0);
    piiDetail = `${total} supported pattern match${total === 1 ? '' : 'es'} reported.`;
  }

  let sanitisationState: PipelineStageState = 'not_attempted';
  let sanitisationDetail = 'Waiting for PII detection.';
  if (piiState === 'skipped') {
    sanitisationState = 'skipped';
    sanitisationDetail = 'Skipped without an active privacy scan.';
  } else if (privacyResult?.status === 'blocked') {
    sanitisationState = 'failed';
    sanitisationDetail = 'Blocked fail-closed; raw observation withheld.';
  } else if (privacyResult?.status === 'sanitized') {
    sanitisationState = 'passed';
    sanitisationDetail = 'Redacted placeholders generated in memory.';
  }

  let egressState: PipelineStageState = 'not_attempted';
  let egressDetail = 'Waiting for sanitised observation.';
  if (privacyResult?.status === 'integration_pending') {
    egressState = 'skipped';
    egressDetail = 'Skipped while privacy engine is disconnected.';
  } else if (privacyResult?.status === 'blocked') {
    egressState = 'failed';
    egressDetail = 'Egress guard rejected this observation.';
  } else if (privacyResult?.status === 'sanitized') {
    if (privacyResult.gatewayVerified) {
      egressState = 'passed';
      egressDetail = 'Client-side egress guard verified the payload.';
    } else {
      egressState = 'failed';
      egressDetail = 'Sanitisation returned without gateway verification.';
    }
  }

  let authState: PipelineStageState = backendPaired ? 'passed' : 'not_attempted';
  let authDetail = backendPaired
    ? 'Pairing token set in session memory.'
    : 'No pairing token configured.';
  if (latestEgress && (latestEgress.httpStatus === 401 || latestEgress.httpStatus === 403)) {
    authState = 'failed';
    authDetail = `Backend rejected authentication or origin (HTTP ${latestEgress.httpStatus}).`;
  }

  let aiState: PipelineStageState = 'not_attempted';
  let aiDetail = 'No AI request sent in this session.';
  if (latestEgress) {
    if (latestEgress.outcome === 'success') {
      aiState = 'passed';
      aiDetail = latestEgress.httpStatus
        ? `Received structured response (HTTP ${latestEgress.httpStatus}).`
        : 'Received structured AI response.';
    } else if (latestEgress.outcome === 'blocked') {
      aiState = 'skipped';
      aiDetail = 'Blocked before reaching AI provider.';
    } else {
      aiState = 'failed';
      aiDetail = latestEgress.httpStatus
        ? `Provider or backend error (HTTP ${latestEgress.httpStatus}).`
        : 'AI request failed before a valid response.';
    }
  }

  const visualPrivacy: PipelineStage = {
    id: 'visual_privacy',
    label: 'Visual privacy processing',
    state: 'disabled',
    detail: 'Disabled until bundled local visual redaction models are validated.',
  };

  return [
    localExtraction,
    { id: 'pii_detection', label: 'PII detection', state: piiState, detail: piiDetail },
    { id: 'sanitisation', label: 'Sanitisation', state: sanitisationState, detail: sanitisationDetail },
    { id: 'egress_validation', label: 'Client egress validation', state: egressState, detail: egressDetail },
    { id: 'backend_auth', label: 'Backend authentication', state: authState, detail: authDetail },
    { id: 'ai_response', label: 'AI provider response', state: aiState, detail: aiDetail },
    visualPrivacy,
  ];
}

export interface PrivacyAuditReport {
  schemaVersion: '1.0';
  product: 'AgentKavach';
  generatedAt: string;
  pageOrigin: string | null;
  scanSummary: {
    status: 'complete' | 'truncated' | 'not_scanned';
    observedElements: number | null;
    piiMatchCount: number | null;
    excludedSensitiveFields: number | null;
    scanDurationMs: number | null;
    sanitizedPayloadBytes: number | null;
    capturedAt: string | null;
  };
  detections: DetectionBreakdownItem[];
  pipelineStages: PipelineStage[];
  egressEvidence: EgressEvidenceRecord[];
  limitations: string[];
}

/**
 * Builds a metadata-only JSON report. Never accepts or embeds raw page text,
 * field values, screenshots, API keys, or Bearer tokens.
 */
export function buildPrivacyAuditReport(params: {
  scanMeta: AuditScanMetadata | null;
  engineMode: PrivacyEngineMode;
  privacyResult: PrivacyResult | null;
  workflowState: WorkflowState;
  backendPaired: boolean;
  egressHistory: EgressEvidenceRecord[];
}): PrivacyAuditReport {
  const { scanMeta, privacyResult, egressHistory } = params;
  const detections = buildDetectionBreakdown(privacyResult);
  const piiMatchCount =
    privacyResult && privacyResult.status !== 'integration_pending'
      ? privacyResult.detections.reduce((sum, d) => sum + d.count, 0)
      : null;

  return {
    schemaVersion: '1.0',
    product: 'AgentKavach',
    generatedAt: new Date().toISOString(),
    pageOrigin: scanMeta?.pageOrigin ?? null,
    scanSummary: {
      status: !scanMeta
        ? 'not_scanned'
        : scanMeta.truncated
          ? 'truncated'
          : 'complete',
      observedElements: scanMeta?.stats.interactiveCount ?? null,
      piiMatchCount,
      excludedSensitiveFields: scanMeta?.stats.excludedSensitiveFieldCount ?? null,
      scanDurationMs: scanMeta?.scanDurationMs ?? null,
      sanitizedPayloadBytes: scanMeta?.sanitizedPayloadBytes ?? null,
      capturedAt: scanMeta?.capturedAt ?? null,
    },
    detections,
    pipelineStages: derivePipelineStages(params),
    egressEvidence: egressHistory.map((rec) => ({
      id: rec.id,
      timestamp: rec.timestamp,
      requestId: rec.requestId,
      outcome: rec.outcome,
      httpStatus: rec.httpStatus,
      sanitizedPayloadBytes: rec.sanitizedPayloadBytes,
      retryCount: rec.retryCount,
      summary: rec.summary,
    })),
    limitations: [...AUDIT_LIMITATIONS],
  };
}

/**
 * Triggers a browser download of the metadata-only audit report JSON and
 * immediately revokes the temporary object URL.
 */
export function downloadPrivacyAuditReport(report: PrivacyAuditReport): string {
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  const filename = `agentkavach-privacy-audit-${stamp}.json`;
  const json = JSON.stringify(report, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return filename;
}
