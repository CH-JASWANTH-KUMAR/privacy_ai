# AgentKavach

> **Your browser. Your data. Your control.**

CH-23 (SHORE Hackathon) — AgentKavach locally detects and redacts sensitive browser information before allowing sanitised context to reach cloud AI models. Built with **WXT**, **React 19**, **TypeScript (strict)**, **Zod**, and a local **Node.js 24** HTTP backend.

---

## Architecture

```text
Browser Page
  → Content Script (runtime-injected via activeTab + scripting)
  → Local DOM Extraction (lib/browser/extract.ts)
      - In-memory only; opaque temporary IDs (element_01, ...)
      - Excludes password / hidden / file / sensitive-autocomplete values before read
  → RawObservation (shared/contracts.ts)
  → Local PII Detection & Redaction (lib/privacy/{detect-pii,redact,sanitize}.ts)
  → SanitizedObservation + In-Memory Canary Registry (TTL 15m, LRU capped)
  → Client Outbound Privacy Guard (lib/privacy/privacy-guard.ts)
      - Strict nested key allowlists + residual PII + double-decoded URL + canary checks
  → Approved Egress Client (lib/privacy/egress-client.ts)
      - Loopback-only default (http://127.0.0.1:8787/api/agent) + Bearer pairing token
  → Local AI Backend (server/index.ts, server/routes/agent.ts)
      - Bearer auth (timing-safe SHA-256) + restrictive CORS + Zod .strict() + server privacy guard
  → AI Provider (server/services/ai-provider.ts — Gemini or OpenAI, AbortController timeout)
  → Validated AgentResponse (click | scroll | navigate only)
  → Browser Action Validator & Executor (lib/browser/{action-validator,action-executor}.ts)
  → Explicit User Approval UI (components/ActionApproval.tsx)
```

---

## Supported PII Categories (Regex Heuristics)

Implemented locally in `lib/privacy/detect-pii.ts`:
- `email` (`[EMAIL_*]`)
- `phone` (`[PHONE_*]`)
- `pan` (`[PAN_*]`)
- `aadhaar` (`[AADHAAR_*]`, UIDAI-shaped leading digit `[2-9]`)
- `credit_card` (`[CARD_*]`, requires Luhn check)
- `upi` (`[UPI_*]`)
- `ifsc` (`[IFSC_*]`)
- `sensitive_field` (excluded `password`, `hidden`, `file`, and sensitive `autocomplete` inputs)

*Not currently detected:* person names, street addresses, dates of birth, non-Luhn test card numbers, or screenshot/image-embedded PII (visual perception remains intentionally disabled).

---

## Chrome Manifest V3 Permissions

Production manifest (`.output/chrome-mv3/manifest.json`):
- `permissions`: `["sidePanel", "activeTab", "scripting"]`
- `host_permissions`: `["http://127.0.0.1:8787/*"]` (origin scope; route & auth enforced independently on the backend)
- `content_security_policy`: `script-src 'self'; object-src 'self'; connect-src http://127.0.0.1:8787;`

No `<all_urls>`, `cookies`, `history`, or `storage` permissions are requested.

---

## Local Setup & Commands

```bash
pnpm install --frozen-lockfile
cp server/.env.example server/.env
```

Generate a pairing token and add it (along with `GEMINI_API_KEY` or `OPENAI_API_KEY` and your loaded extension ID) to `server/.env`:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run checks and build:
```bash
pnpm compile
pnpm test
pnpm test:privacy
pnpm test:all
pnpm build
pnpm server:dev
```

---

## Documentation

- [server/README.md](server/README.md) — Backend setup, auth token, CORS, and env variables
- [docs/DEMO-GUIDE.md](docs/DEMO-GUIDE.md) — Step-by-step live Chrome demo guide
- [docs/FINAL-E2E-TEST-REPORT.md](docs/FINAL-E2E-TEST-REPORT.md) — Verified test, build, startup, and bundle audit results
- [docs/SECURITY-THREAT-MODEL.md](docs/SECURITY-THREAT-MODEL.md) — Trust boundaries, threats, and mitigations
- [docs/E2E-INTEGRATION-NOTES.md](docs/E2E-INTEGRATION-NOTES.md) — Integration architecture and canary lifecycle
- [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md) — Honest limitations and unimplemented features
