import { Clock } from 'lucide-react';
import type { ActivityLogEntry } from '../lib/browser/contracts';

interface ActivityLogProps {
  entries: ActivityLogEntry[];
}

function getTone(type: ActivityLogEntry['type']): 'ok' | 'warn' | 'err' | 'info' {
  switch (type) {
    case 'privacy_sanitized':
    case 'action_executed':
    case 'agent_response_received':
      return 'ok';
    case 'privacy_pending':
    case 'scan_truncated':
    case 'detections_found':
    case 'action_proposed':
      return 'warn';
    case 'privacy_blocked':
    case 'scan_failed':
    case 'agent_error':
    case 'action_blocked':
    case 'action_rejected':
      return 'err';
    default:
      return 'info';
  }
}

export function ActivityLog({ entries }: ActivityLogProps) {
  return (
    <section className="ak-surface" aria-label="Activity timeline">
      <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
        <h2 className="ak-section-title">Activity history</h2>
        <span className="ak-meta">Metadata only</span>
      </div>

      {entries.length === 0 ? (
        <div className="ak-pad" style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
          <Clock
            size={16}
            strokeWidth={1.5}
            color="var(--ink-muted)"
            style={{ flexShrink: 0, marginTop: '2px' }}
            aria-hidden="true"
          />
          <p className="ak-muted">
            Scans, privacy decisions, and action outcomes appear here. Raw page values are never recorded.
          </p>
        </div>
      ) : (
        <ol className="ak-timeline">
          {entries.map((entry) => (
            <li key={entry.id} className="ak-timeline-item">
              <span
                className={`ak-tl-dot ak-tl-${getTone(entry.type)}`}
                aria-hidden="true"
              />
              <div className="ak-tl-body">
                <div className="ak-tl-top">
                  <span className="ak-tl-summary">{entry.summary}</span>
                  <span className="ak-meta">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
                {entry.detail && (
                  <p className="ak-tl-detail">{entry.detail}</p>
                )}
                {entry.code && (
                  <span className="ak-code-tag">{entry.code}</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
