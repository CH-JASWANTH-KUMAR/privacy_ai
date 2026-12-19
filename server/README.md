# PrivyAgent — Local Privacy Engine & AI Backend (Member 2)

## Owned Modules

- `shared/contracts.ts` — Canonical shared TypeScript contracts matching `lib/browser/contracts.ts`
- `lib/privacy/` — Browser-compatible local PII detection, redaction, sanitisation, outbound privacy guard, and single approved egress client
- `server/` — Minimal Node.js AI backend (`GET /health`, `POST /api/agent`) with strict Zod validation and defense-in-depth privacy checks
- `tests/privacy/` — Synthetic PII, redaction, egress gateway, and backend security tests

## Integration for Member 1

1. Replace the local mirror in `lib/browser/contracts.ts` with re-exports from `../../shared/contracts`.
2. Connect the privacy engine inside the extension via `lib/browser/privacy-bridge.ts`:

```ts
import { sanitizeObservation, sendSanitizedToAgent } from '../privacy';
import {
  createPrivacyEngineAdapter,
  setPrivacyEngineAdapter,
} from './privacy-bridge';

setPrivacyEngineAdapter(
  createPrivacyEngineAdapter({ sanitizeObservation, sendSanitizedToAgent }),
);
```

3. Optionally configure a non-default backend URL using `configureEgressClient({ endpointUrl })` from `lib/privacy`.

## Running the AI Backend

```bash
# Copy server/.env.example to your local environment and set GEMINI_API_KEY or OPENAI_API_KEY
node server/index.ts
```

Note: Node.js v24 can run TypeScript directly or via your preferred TS runner. Without a configured API key, `POST /api/agent` intentionally returns HTTP `503` (it never fabricates responses).

## API Contract

### `GET /health`
Returns service readiness and whether an AI provider API key is configured (never exposes secrets).

### `POST /api/agent`
Accepts strictly:
```json
{
  "task": "Summarize this page",
  "observation": { "...SanitizedObservation..." }
}
```

Rejects:
- `RawObservation` fields (`visibleText`, `stats`, `value`, `valueExcluded`, etc.) → HTTP `400`
- Unredacted screenshot fields (`sanitizedScreenshot`, `screenshot`, etc.) → HTTP `400`
- Residual PII or secret assignments in `observation` or `task` → HTTP `422`
- Missing API key configuration → HTTP `503`
- Invalid AI outputs or unsafe/unknown/disabled click targets → HTTP `502`

Supported action types: `click`, `scroll`, `navigate` (no arbitrary JavaScript).

## Known Limitations

- Regex-based PII detection is heuristic and does not guarantee identity validity or zero leakage across unseen formats.
- `gatewayVerified: true` means local sanitisation and outbound validation checks passed for that text observation, not a universal zero-leak guarantee.
- Visual perception / screenshot redaction (MediaPipe Tasks Vision) is **not implemented** and remains disabled.
