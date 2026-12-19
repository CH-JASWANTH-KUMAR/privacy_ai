import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDetectionBreakdown,
  buildPrivacyAuditReport,
  derivePipelineStages,
  downloadPrivacyAuditReport,
  type AuditScanMetadata,
  type EgressEvidenceRecord,
} from '../../lib/browser/privacy-audit';
import type { PrivacyResult } from '../../lib/browser/contracts';

const sampleScanMeta: AuditScanMetadata = {
  pageTitle: 'NovaCart Pay — Synthetic Checkout',
  pageOrigin: 'http://127.0.0.1:4173',
  capturedAt: '2026-12-19T09:15:00.000Z',
  truncated: false,
  scanDurationMs: 42,
  sanitizedPayloadBytes: 618,
  stats: {
    headingCount: 3,
    interactiveCount: 12,
    textLength: 480,
    excludedSensitiveFieldCount: 4,
    excludedElementCount: 2,
  },
};

const sampleSanitized: PrivacyResult = {
  status: 'sanitized',
  observation: {
    observationId: 'obs_audit_1',
    documentId: 'doc_audit_1',
    tabId: 1,
    title: 'NovaCart Pay',
    url: 'http://127.0.0.1:4173/privacy-test-page.html',
    sanitizedText: 'RAW_MUST_NOT_APPEAR_IN_REPORT [EMAIL_1] [PHONE_1]',
    headings: [],
    elements: [],
    capturedAt: '2026-12-19T09:15:00.000Z',
    verifiedAt: '2026-12-19T09:15:00.042Z',
    truncated: false,
    truncationReasons: [],
  },
  detections: [
    { category: 'email', count: 2, placeholderPrefix: 'EMAIL', label: 'Email Address' },
    { category: 'phone', count: 1, placeholderPrefix: 'PHONE', label: 'Phone Number' },
    { category: 'financial', count: 1, placeholderPrefix: 'PAN', label: 'PAN Identifier' },
    { category: 'other', count: 1, placeholderPrefix: 'AADHAAR', label: 'Aadhaar-shaped ID' },
    { category: 'financial', count: 1, placeholderPrefix: 'UPI', label: 'UPI ID' },
    { category: 'sensitive_field', count: 3, placeholderPrefix: 'REDACTED', label: 'Sensitive Field' },
  ],
  gatewayVerified: true,
};

const sampleEgress: EgressEvidenceRecord[] = [
  {
    id: 'eg_1',
    timestamp: '2026-12-19T09:15:05.000Z',
    requestId: 'req_audit_123',
    outcome: 'success',
    httpStatus: 200,
    sanitizedPayloadBytes: 618,
    retryCount: null,
    summary: 'Sanitised request completed',
  },
];

describe('privacy-audit metadata and report export', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns null counts before scanning (never fabricates zero counts)', () => {
    const breakdown = buildDetectionBreakdown(null);
    expect(breakdown.every((row) => row.count === null)).toBe(true);

    const pendingBreakdown = buildDetectionBreakdown({
      status: 'integration_pending',
      reason: 'Not connected',
    });
    expect(pendingBreakdown.every((row) => row.count === null)).toBe(true);
  });

  it('binds real detection counts and keeps visual privacy disabled', () => {
    const breakdown = buildDetectionBreakdown(sampleSanitized);
    const byKey = Object.fromEntries(breakdown.map((b) => [b.key, b.count]));
    expect(byKey.email).toBe(2);
    expect(byKey.phone).toBe(1);
    expect(byKey.pan).toBe(1);
    expect(byKey.aadhaar).toBe(1);
    expect(byKey.card).toBe(0);
    expect(byKey.upi).toBe(1);
    expect(byKey.ifsc).toBe(0);
    expect(byKey.sensitive_field).toBe(3);

    const stages = derivePipelineStages({
      scanMeta: sampleScanMeta,
      engineMode: 'connected',
      privacyResult: sampleSanitized,
      workflowState: 'sanitised',
      backendPaired: true,
      egressHistory: sampleEgress,
    });

    const stageMap = Object.fromEntries(stages.map((s) => [s.id, s.state]));
    expect(stageMap.local_extraction).toBe('passed');
    expect(stageMap.pii_detection).toBe('passed');
    expect(stageMap.sanitisation).toBe('passed');
    expect(stageMap.egress_validation).toBe('passed');
    expect(stageMap.backend_auth).toBe('passed');
    expect(stageMap.ai_response).toBe('passed');
    expect(stageMap.visual_privacy).toBe('disabled');
  });

  it('reports failed and skipped pipeline stages accurately', () => {
    const blockedStages = derivePipelineStages({
      scanMeta: sampleScanMeta,
      engineMode: 'connected',
      privacyResult: {
        status: 'blocked',
        reason: 'Canary detected',
        blockedCategories: ['canary_leak'],
        detections: [{ category: 'email', count: 1, placeholderPrefix: 'EMAIL' }],
      },
      workflowState: 'blocked',
      backendPaired: false,
      egressHistory: [
        {
          id: 'eg_b',
          timestamp: '2026-12-19T09:16:00.000Z',
          requestId: null,
          outcome: 'blocked',
          httpStatus: null,
          sanitizedPayloadBytes: null,
          retryCount: null,
          summary: 'Blocked locally',
        },
      ],
    });
    const byId = Object.fromEntries(blockedStages.map((s) => [s.id, s.state]));
    expect(byId.sanitisation).toBe('failed');
    expect(byId.egress_validation).toBe('failed');
    expect(byId.backend_auth).toBe('not_attempted');
    expect(byId.ai_response).toBe('skipped');
    expect(byId.visual_privacy).toBe('disabled');

    const failedScanStages = derivePipelineStages({
      scanMeta: null,
      engineMode: 'connected',
      privacyResult: null,
      workflowState: 'error',
      backendPaired: false,
      egressHistory: [],
    });
    const failMap = Object.fromEntries(failedScanStages.map((s) => [s.id, s.state]));
    expect(failMap.local_extraction).toBe('failed');
    expect(failMap.pii_detection).toBe('skipped');
    expect(failMap.sanitisation).toBe('skipped');
  });

  it('exports metadata-only JSON excluding raw text, values, and secrets', () => {
    const report = buildPrivacyAuditReport({
      scanMeta: sampleScanMeta,
      engineMode: 'connected',
      privacyResult: sampleSanitized,
      workflowState: 'sanitised',
      backendPaired: true,
      egressHistory: sampleEgress,
    });

    const serialized = JSON.stringify(report);
    expect(report.product).toBe('AgentKavach');
    expect(report.pageOrigin).toBe('http://127.0.0.1:4173');
    expect(report.scanSummary.piiMatchCount).toBe(9);
    expect(report.scanSummary.scanDurationMs).toBe(42);
    expect(report.scanSummary.sanitizedPayloadBytes).toBe(618);
    expect(report.egressEvidence[0]?.requestId).toBe('req_audit_123');
    expect(report.limitations.length).toBeGreaterThanOrEqual(3);
    expect(serialized).not.toContain('RAW_MUST_NOT_APPEAR_IN_REPORT');
    expect(serialized).not.toContain('sanitizedText');
    expect(serialized).not.toContain('Authorization');
    expect(serialized).not.toContain('Bearer');
  });

  it('triggers download via object URL and revokes it cleanly', () => {
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-audit-url');
    const revokeUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const report = buildPrivacyAuditReport({
      scanMeta: sampleScanMeta,
      engineMode: 'connected',
      privacyResult: sampleSanitized,
      workflowState: 'sanitised',
      backendPaired: true,
      egressHistory: sampleEgress,
    });

    const filename = downloadPrivacyAuditReport(report);
    expect(filename).toMatch(/^agentkavach-privacy-audit-.*\.json$/);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-audit-url');
  });
});
