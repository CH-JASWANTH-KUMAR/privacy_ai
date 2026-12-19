import type { ReactNode } from 'react';

interface MarkdownMessageProps {
  text: string;
}

const INLINE_PATTERN =
  /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\[(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+\])/g;

const REDACTED_TOKEN_PATTERN =
  /^\[(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+\]$/;

function renderInline(content: string, keyPrefix: string): ReactNode[] {
  const tokens = content.split(INLINE_PATTERN);
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (!token) return null;

    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      return (
        <code key={key} className="ak-md-code">
          {token.slice(1, -1)}
        </code>
      );
    }

    if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      return <strong key={key}>{token.slice(2, -2)}</strong>;
    }

    if (REDACTED_TOKEN_PATTERN.test(token)) {
      return (
        <span key={key} className="ak-token-inline">
          {token}
        </span>
      );
    }

    const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
    if (linkMatch) {
      const label = linkMatch[1] ?? '';
      const href = linkMatch[2] ?? '';
      return (
        <a
          key={key}
          href={href}
          className="ak-md-link"
          target="_blank"
          rel="noopener noreferrer"
        >
          {label}
        </a>
      );
    }

    return token;
  });
}

/**
 * Lightweight, zero-dependency, XSS-safe Markdown renderer for assistant replies.
 * Renders React elements directly (never uses dangerouslySetInnerHTML), highlights
 * redacted privacy placeholders, and restricts links strictly to http(s).
 */
export function MarkdownMessage({ text }: MarkdownMessageProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push(
        <pre key={`pre-${blocks.length}`} className="ak-md-pre">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Heading (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 3;
      const body = headingMatch[2] ?? '';
      if (level === 1) {
        blocks.push(
          <h3 key={`h-${blocks.length}`} className="ak-md-h">
            {renderInline(body, `h-${blocks.length}`)}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={`h-${blocks.length}`} className="ak-md-h ak-md-h-sub">
            {renderInline(body, `h-${blocks.length}`)}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${blocks.length}`} className="ak-md-list">
          {items.map((item, idx) => (
            <li key={`li-${idx}`}>{renderInline(item, `ul-${blocks.length}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${blocks.length}`} className="ak-md-list ak-md-list-ol">
          {items.map((item, idx) => (
            <li key={`li-${idx}`}>{renderInline(item, `ol-${blocks.length}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim().length > 0 &&
      !/^(?:```|#{1,3}\s+|[-*•]\s+|\d+\.\s+)/.test((lines[i] ?? '').trim())
    ) {
      paraLines.push((lines[i] ?? '').trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${blocks.length}`} className="ak-md-p">
        {renderInline(paraLines.join(' '), `p-${blocks.length}`)}
      </p>,
    );
  }

  return <div className="ak-md">{blocks}</div>;
}
