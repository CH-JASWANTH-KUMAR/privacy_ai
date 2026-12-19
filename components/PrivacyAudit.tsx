import {
  CheckCircle2,
  Download,
  EyeOff,
  MinusCircle,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  AUDIT_LIMITATIONS,
  buildDetectionBreakdown,
  buildPrivacyAuditReport,
  derivePipelineStages,
  downloadPrivacyAuditReport,
  type AuditScanMetadata,
  type EgressEvidenceRecord,
  type PipelineStageState,
} from '../lib/browser/privacy-audit';
import type {
  PrivacyEngineMode,
  PrivacyResult,
  WorkflowState,
} from '../lib/browser/contracts';

interface PrivacyAuditProps {
  scanMeta: AuditScanMetadata | null;
  engineMode: PrivacyEngineMode;
  privacyResult: PrivacyResult | null;
  workflowState: WorkflowState;
  backendPaired: boolean;
  egressHistory: EgressEvidenceRecord[];
}

const STAGE_BADGES: Record<
  PipelineStageState,
  { label: string; tone: 'positive' | 'danger' | 'warning' | 'neutral' }
> = {
  passed: { label: 'Passed', tone: 'positive' },
  failed: { label: 'Failed', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'warning' },
  not_attempted: { label: 'Not attempted', tone: 'neutral' },
  disabled: { label: 'Disabled', tone: 'neutral' },
};

function renderStageIcon(state: PipelineStageState) {
  switch (state) {
    case 'passed':
      return <CheckCircle2 size={15} strokeWidth={1.5} color="var(--positive)" aria-hidden="true" />;
    case 'failed':
      return <XCircle size={15} strokeWidth={1.5} color="var(--danger)" aria-hidden="true" />;
    case 'disabled':
      return <EyeOff size={15} strokeWidth={1.5} color="var(--ink-muted)" aria-hidden="true" />;
    default:
      return <MinusCircle size={15} strokeWidth={1.5} color="var(--ink-muted)" aria-hidden="true" />;
  }
}

export function PrivacyAudit({
  scanMeta,
  engineMode,
  privacyResult,
  workflowState,
  backendPaired,
  egressHistory,
}: PrivacyAuditProps) {
  const detections = buildDetectionBreakdown(privacyResult);
  const stages = derivePipelineStages({
    scanMeta,
    engineMode,
    privacyResult,
    workflowState,
    backendPaired,
    egressHistory,
  });

  const piiTotal =
    privacyResult && privacyResult.status !== 'integration_pending'
      ? privacyResult.detections.reduce((sum, d) => sum + d.count, 0)
      : null;

  const handleExport = () => {
    const report = buildPrivacyAuditReport({
      scanMeta,
      engineMode,
      privacyResult,
      workflowState,
      backendPaired,
      egressHistory,
    });
    downloadPrivacyAuditReport(report);
  };

  return (
    <main className="ak-main" aria-label="Privacy audit dashboard">
      {/* Scan summary */}
      <section className="ak-surface" aria-label="Audit scan summary">
        <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={16} strokeWidth={1.5} color="var(--accent-blue)" aria-hidden="true" />
            <h2 className="ak-section-title">Privacy audit</h2>
          </span>
          <button
            type="button"
            className="ak-btn ak-btn-secondary"
            style={{ height: '30px', fontSize: '12px', padding: '0 10px' }}
            onClick={handleExport}
          >
            <Download size={14} strokeWidth={1.5} />
            Export JSON
          </button>
        </div>

        <div className="ak-pad ak-stack-sm">
          <p className="ak-page-title" title={scanMeta?.pageTitle ?? undefined}>
            {scanMeta ? scanMeta.pageTitle : 'No page scanned yet'}
          </p>
          <p className="ak-page-origin">
            {scanMeta?.pageOrigin ?? 'Run a local scan on Overview to collect audit evidence.'}
          </p>
          {scanMeta && (
            <p className="ak-meta" style={{ margin: 0 }}>
              Status: {scanMeta.truncated ? 'Partial (truncated)' : 'Complete'}
              {scanMeta.scanDurationMs !== null ? ` · ${scanMeta.scanDurationMs} ms` : ''}
            </p>
          )}
        </div>

        <div className="ak-stat-strip">
          <div className="ak-stat-cell">
            <span className="ak-stat-num">{scanMeta ? scanMeta.stats.interactiveCount : '—'}</span>
            <span className="ak-stat-label">Elements</span>
          </div>
          <div className="ak-stat-cell">
            <span className="ak-stat-num">{piiTotal !== null ? piiTotal : '—'}</span>
            <span className="ak-stat-label">PII matches</span>
          </div>
          <div className="ak-stat-cell">
            <span className="ak-stat-num">
              {scanMeta ? scanMeta.stats.excludedSensitiveFieldCount : '—'}
            </span>
            <span className="ak-stat-label">Excluded</span>
          </div>
        </div>
      </section>

      {/* Pipeline status */}
      <section className="ak-surface" aria-label="Privacy pipeline status">
        <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 className="ak-section-title">Pipeline stages</h2>
          <span className="ak-meta">7 stages</span>
        </div>
        <ul className="ak-row-list">
          {stages.map((stage) => {
            const badge = STAGE_BADGES[stage.state];
            return (
              <li key={stage.id} className="ak-list-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ display: 'flex', gap: '8px', minWidth: 0, flex: 1 }}>
                  <span style={{ flexShrink: 0, marginTop: '2px' }}>
                    {renderStageIcon(stage.state)}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '13px', fontWeight: 450, color: 'var(--ink)' }}>
                      {stage.label}
                    </div>
                    <p className="ak-tl-detail">{stage.detail}</p>
                  </div>
                </div>
                <span className={`ak-status-pill ak-tone-${badge.tone}`}>
                  {badge.label}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Detection breakdown */}
      <section className="ak-surface" aria-label="Detection category breakdown">
        <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 className="ak-section-title">Detection breakdown</h2>
          {piiTotal !== null && <span className="ak-meta">{piiTotal} total</span>}
        </div>
        <ul className="ak-row-list">
          {detections.map((item) => (
            <li key={item.key} className="ak-detection-row">
              <div className="ak-detection-left">
                <span
                  className={`ak-cat-dot ${item.key === 'sensitive_field' ? 'ak-cat-dot-sensitive' : ''}`}
                  aria-hidden="true"
                />
                <span className="ak-detection-name">{item.label}</span>
              </div>
              <div className="ak-detection-right">
                {item.placeholderPrefix && (
                  <span className="ak-token-tag">[{item.placeholderPrefix}_*]</span>
                )}
                <span className="ak-count">{item.count !== null ? item.count : '—'}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Egress evidence */}
      <section className="ak-surface" aria-label="Egress evidence log">
        <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 className="ak-section-title">Egress evidence</h2>
          <span className="ak-meta">Metadata only</span>
        </div>
        {egressHistory.length === 0 ? (
          <div className="ak-pad">
            <p className="ak-muted">
              No outbound AI requests recorded in this session. Absence of blocked requests does not guarantee zero leakage.
            </p>
          </div>
        ) : (
          <ul className="ak-row-list">
            {egressHistory.map((rec) => {
              const tone =
                rec.outcome === 'success'
                  ? 'positive'
                  : rec.outcome === 'blocked'
                    ? 'warning'
                    : 'danger';
              return (
                <li key={rec.id} className="ak-list-row" style={{ alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '12.5px', fontWeight: 500, color: 'var(--ink)' }}>
                      {rec.summary}
                    </div>
                    <p className="ak-meta" style={{ margin: '2px 0 0' }}>
                      {new Date(rec.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                      {rec.httpStatus !== null ? ` · HTTP ${rec.httpStatus}` : ''}
                      {rec.sanitizedPayloadBytes !== null
                        ? ` · ${rec.sanitizedPayloadBytes} B`
                        : ''}
                      {rec.retryCount !== null ? ` · ${rec.retryCount} retries` : ''}
                    </p>
                    {rec.requestId && (
                      <span className="ak-code-tag">{rec.requestId}</span>
                    )}
                  </div>
                  <span className={`ak-status-pill ak-tone-${tone}`}>
                    {rec.outcome}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Limitations */}
      <section className="ak-surface ak-pad ak-stack-sm" aria-label="Audit limitations">
        <h2 className="ak-section-title">Limitations</h2>
        <ul style={{ margin: 0, paddingLeft: '16px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {AUDIT_LIMITATIONS.map((note) => (
            <li key={note} className="ak-muted" style={{ fontSize: '12px' }}>
              {note}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
