# AgentKavach — Browser Extension Security Threat Model

**Branch:** `feat/browser-security-hardening`  
**Scope:** Browser extension layer owned by Member 1 (`entrypoints/**`, `components/**`, `lib/browser/**`, `tests/browser/**`).  
**Out of Scope (Member 2):** `shared/contracts.ts`, `lib/privacy/**`, `server/**`, `tests/privacy/**`.

---

## 1. Trust Boundaries

1. **Untrusted Webpage DOM → Content Script (`entrypoints/content.ts`, `lib/browser/extract.ts`)**  
   Webpage markup, text, form values, and dynamically mutated nodes are untrusted and may contain PII, secrets, or prompt-injection payloads.
2. **Content Script ↔ Background Worker ↔ Side Panel (`lib/browser/messaging.ts`)**  
   Runtime messages cross extension execution contexts. Only messages from `browser.runtime.id` matching strict runtime payload validators are accepted.
3. **Side Panel → Privacy Integration Boundary (`lib/browser/privacy-bridge.ts`)**  
   Transient `RawObservation` objects enter this boundary in memory only. No external AI path exists in the browser layer.
4. **AI-Proposed Action → Action Validator → Browser Executor (`lib/browser/action-validator.ts`, `lib/browser/action-executor.ts`)**  
   Any proposed action is treated as untrusted until validated for shape, tab/document freshness, element identity, allowlist policy, high-impact restrictions, and explicit user approval.

---

## 2. Threats, Mitigations, and Verification Status

| Threat | Mitigation | Status |
| --- | --- | --- |
| Secret field leakage (`password`, `hidden`, `file`, `cc-*`, `one-time-code`) | Checked by `type`/`autocomplete` *before* touching `.value`; hidden inputs excluded before registry insertion. | **Verified** (Vitest getter-spy tests) |
| Raw observation persistence or console leakage | No `localStorage`, `sessionStorage`, `chrome.storage`, or `console.log` calls in extraction/messaging/bridge paths; React state retains only numeric `ScanMeta`. | **Verified** (code audit + Vitest spy) |
| Outbound egress before privacy verification | Browser extension contains **zero** outbound `fetch` calls. `sendSanitizedTask()` enforces `mode === 'connected'`, `status === 'sanitized'`, and `gatewayVerified === true`. | **Verified** (Vitest fetch spy + adapter tests) |
| Raw-data fallback on privacy engine error | `sanitizePageObservation()` catches errors and returns `status: 'blocked'` (fail-closed) with `blockedCategories: ['engine_error']`. | **Verified** (Vitest) |
| Unsafe navigation (`javascript:`, `data:`, `vbscript:`, `blob:`, `file:`, credentials, control chars, >2048 chars) | `validateNavigationUrl()` restricts strictly to `http:`/`https:` without embedded credentials, control chars, or excessive length. | **Verified** (Vitest) |
| Arbitrary JS / CSS selector execution | `validateActionShape()` accepts only `click` (by `element_\d+`), `scroll` (`up`/`down`), and `navigate` (`url`) with exact key counts. | **Verified** (Vitest) |
| Stale or mutated DOM click/scroll (including SPA `pushState`) | Revalidates `documentId`, `tabId`, `window.location.href`, `isConnected`, visibility, enabled state, and element identity fingerprint immediately before execution. | **Verified** (Vitest) |
| High-impact automated actions (payments, deletion, submit inputs) | `detectHighImpactAction()` and `isApprovedClickElement()` block payment/deletion/submit actions; explicit user approval UI required for all valid actions. | **Verified** (Vitest) |
| Sensitive metadata leakage in errors / Activity Log | `redactSensitiveMetadata()` strips URL credentials, query strings, fragments, email-like strings, and 10–16 digit numeric tokens before display/logging. Structured `code` field added. | **Verified** (Vitest) |
| Unauthorized or malformed extension messages | Sender ID check (`sender.id === browser.runtime.id`) plus `isValidBackgroundRequest()` / `isValidContentRequest()` guards. | **Implemented** (payload validators verified in Vitest; Chrome runtime sender spoof requires live Chrome QA) |
| Hung content script / closed tab during scan | `withTimeout()` (`PING_MS = 2000`, `SCAN_MS = 10000`, `ACTION_MS = 5000`) and `isTabClosedError()` return structured `TIMEOUT` / `TAB_CLOSED` errors. | **Verified** (Vitest) |
| Screenshot exfiltration | `VISUAL_PERCEPTION_BOUNDARY` keeps screenshot capture and transmission strictly disabled (`enabled: false`). | **Verified** (Vitest) |

---

## 3. Audit Findings Addressed in This Branch

1. **Missing runtime sender & payload validation** in `entrypoints/background.ts` and `entrypoints/content.ts` — added `sender.id === browser.runtime.id` checks and strict shape validators (`isValidBackgroundRequest`, `isValidContentRequest`).
2. **Unredacted error strings** in `lib/browser/messaging.ts` — `toSafeErrorMessage()` previously echoed messages up to 200 chars verbatim. Added `redactSensitiveMetadata()` to strip credentials, query parameters, fragments, emails, and long numeric tokens.
3. **No timeout / tab-closed classification** — hung tabs could stall scanning indefinitely. Added `withTimeout()` and `isTabClosedError()` with safe actionable errors.
4. **URL control-character & length gaps** in `validateNavigationUrl()` — added control-character rejection and a 2,048-character cap.
5. **Activity Log lacked structured codes** — added optional `code` field to `ActivityLogEntry` and passed every `detail` string through `redactSensitiveMetadata()`.

---

## 4. Updated Status After Finalization (`feat/privyagent-finalization`)

- **Local privacy engine & outbound gateway (`lib/privacy/**`)**: Implemented, wired into `entrypoints/sidepanel/main.tsx`, and verified by automated tests (`tests/privacy/**` + `tests/browser/e2e-integration.test.ts`). Strict nested key allowlists, double percent-decode URL scanning, circular object rejection, and loopback-only default endpoint restriction are active.
- **Canary lifecycle**: Bounded TTL (15 min), LRU cap (32 docs / 500 entries), and automatic clearing on rescan, navigation, tab closure, and unmount.
- **Local backend authentication (`server/index.ts`)**: `POST /api/agent` requires `Authorization: Bearer <PRIVYAGENT_AUTH_TOKEN>` (timing-safe SHA-256 comparison). Returns `503` if unconfigured, `401` if invalid/missing, `405` for non-POST, and `403` for unlisted CORS origins (`ALLOW_LOCALHOST_CORS` defaults to `false`). Does not protect against a fully compromised host / same-OS-user malicious process.
- **Still unimplemented / pending live test:** Person names, addresses, DOBs, non-Luhn cards, visual screenshot/face redaction (disabled), live external Gemini/OpenAI API verification (no key in this environment), and interactive Chrome `Load unpacked` QA.
