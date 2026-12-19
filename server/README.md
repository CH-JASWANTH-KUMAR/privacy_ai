# PrivyAgent — Local Privacy Engine & AI Backend (Member 2)

## Owned Modules

- `shared/contracts.ts` — Canonical shared TypeScript contracts matching `lib/browser/contracts.ts`
- `lib/privacy/` — Browser-compatible local PII detection, redaction, sanitisation, outbound privacy guard, local-only canary registry, and single approved egress client
- `server/` — Minimal Node.js AI backend (`GET /health`, `POST /api/agent`) bound to `127.0.0.1` by default with strict Zod validation, `AbortController` timeouts, and defense-in-depth privacy checks
- `tests/privacy/` — Synthetic PII, redaction, canary leakage, egress gateway, CORS, timeout, and backend security tests

## Scripts

```bash
pnpm compile       # TypeScript strict check
pnpm test          # Browser extension tests (tests/browser/**)
pnpm test:privacy  # Privacy & backend security tests (tests/privacy/**)
pnpm test:all      # Run both browser and privacy/backend suites
pnpm server:dev    # Start the local AI backend on http://127.0.0.1:8787
pnpm build         # Build production Chrome MV3 extension (.output/chrome-mv3/)
```

## Integration for Member 1

1. Connect the privacy engine inside the extension via `lib/browser/privacy-bridge.ts`:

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

2. `DEFAULT_AGENT_API_URL` is `http://127.0.0.1:8787/api/agent`. Override via `configureEgressClient({ endpointUrl })` if needed.

3. **Local-Only Canary Registry (no breaking contract change):**
   `sanitizeObservation()` automatically registers detected raw PII values (and any unexpected non-password sensitive field values) in memory for `rawObservation.documentId`. `sendSanitizedToAgent(task, observation)` checks those values automatically before egress without transmitting or serializing them.

   Member 1 may also manage canaries explicitly using:
   ```ts
   import {
     registerCanaryValues,
     clearCanaryValues,
     clearAllCanaryValues,
     type CanaryRegistration,
   } from '../privacy';
   ```
   Call `clearCanaryValues(documentId)` when a tab closes or a fresh scan invalidates a previous document.

## Running the AI Backend

1. Copy `server/.env.example` into your local environment (never commit secrets).
2. Set `GEMINI_API_KEY` or `OPENAI_API_KEY`.
3. Set `ALLOWED_EXTENSION_IDS` to your unpacked/published Chrome extension ID so CORS accepts requests from your extension.
4. Start the backend:
   ```bash
   pnpm server:dev
   ```

Without a configured API key, `POST /api/agent` intentionally returns HTTP `503` (it never fabricates responses).

## API Contract

### `GET /health`
Returns service readiness and whether an AI provider API key is configured (never exposes secrets).

### `POST /api/agent`
Accepts strictly `{ task, observation }` where `observation` is a `SanitizedObservation`.

Rejects:
- `RawObservation` fields (`visibleText`, `stats`, `value`, `valueExcluded`, etc.) → HTTP `400`
- Unredacted screenshot fields (`sanitizedScreenshot`, `screenshot`, etc.) → HTTP `400`
- Residual PII or secret assignments in `observation` or `task` → HTTP `422`
- Unconfigured/unlisted CORS origins (including unlisted `chrome-extension://` IDs) → HTTP `403`
- Missing API key configuration → HTTP `503`
- AI provider timeouts (`AbortController`) → HTTP `504`
- Invalid AI outputs, unsafe `navigate` URLs (non-http(s), credentials, control chars, >2,048 chars), or invalid/disabled `click` targets → HTTP `502`

Supported action types: `click`, `scroll`, `navigate` (no arbitrary JavaScript).

## Security Notes & Known Limitations

- **CORS is NOT authentication:** CORS restricts browser-initiated cross-origin requests only. It does **not** protect `http://127.0.0.1:8787` against arbitrary local processes.
- **PII detection scope:** Detects email, Indian phone, PAN, Aadhaar-shaped 12-digit numbers, Luhn-valid cards, UPI, IFSC, password fields, and sensitive form-field metadata. Does **not** claim detection of names, addresses, or dates of birth.
- **Heuristic limits:** Regex-based detection is heuristic and does not guarantee identity validity or universal zero leakage beyond the tested patterns and transmission paths.
- `gatewayVerified: true` confirms local sanitisation and outbound validation checks succeeded for that text observation only.
- **Visual perception:** Screenshot capture/redaction (MediaPipe Tasks Vision) is not implemented and remains disabled.
