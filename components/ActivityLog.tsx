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
    <section className="pa-card">
      <div className="pa-section-head">
        <h2>Activity Log</h2>
        <span className="pa-muted-mono">Safe metadata only</span>
      </div>

      {entries.length === 0 ? (
        <p className="pa-empty">No activity recorded in this session yet.</p>
      ) : (
        <ol className="pa-log-list">
          {entries.map((entry) => (
            <li key={entry.id} className="pa-log-item">
              <span
                className={`pa-log-dot pa-log-dot-${getTone(entry.type)}`}
                aria-hidden="true"
              />
              <div className="pa-log-body">
                <div className="pa-log-row">
                  <span className="pa-log-summary">
                    {entry.summary}
                    {entry.code && (
                      <span className="pa-muted-mono"> [{entry.code}]</span>
                    )}
                  </span>
                  <span className="pa-muted-mono">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
                {entry.detail && (
                  <p className="pa-log-detail">{entry.detail}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
