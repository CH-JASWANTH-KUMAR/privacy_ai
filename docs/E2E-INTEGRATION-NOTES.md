# PrivyAgent — End-to-End Browser Integration Notes

**Branch:** `feat/e2e-browser-integration`  
**Base:** `origin/main` (`a90689b`)

---

## 1. What Was Wired

1. **Canonical shared contracts (`lib/browser/contracts.ts`)**  
   Replaced duplicate type definitions with re-exports from `../../shared/contracts`. Kept only browser-UI-local `WorkflowState` and extended `ActivityLogEntry` with optional `code?: string`.
2. **Privacy engine adapter (`entrypoints/sidepanel/main.tsx`)**  
   Calls `setPrivacyEngineAdapter(createPrivacyEngineAdapter({ sanitizeObservation, sendSanitizedToAgent }))` synchronously before `createRoot(...).render(<App />)`, guaranteeing the adapter is connected before any user action runs.
3. **MV3 permissions & CSP (`wxt.config.ts`)**  
   Added minimal endpoint-scoped `host_permissions` (`http://localhost:8787/api/agent`, `http://127.0.0.1:8787/api/agent`) and `connect-src http://localhost:8787 http://127.0.0.1:8787;` in `content_security_policy.extension_pages`. No `<all_urls>`, `cookies`, `history`, or `storage` permissions were added.
4. **Action validation state transitions (`entrypoints/sidepanel/App.tsx`)**  
   Updated `handleSubmitTask` so invalid or high-impact proposed actions transition explicitly to `blocked` (with `HIGH_IMPACT_BLOCKED` / `ACTION_BLOCKED` codes) rather than remaining `action_proposed`.

---

## 2. Canary Validation (`knownRawValues`) Inspection

- `lib/privacy/egress-client.ts` accepts an optional 3rd parameter `knownRawValues?: readonly string[]` on `sendSanitizedToAgent(task, observation, knownRawValues)`.
- `lib/privacy/sanitize.ts` does **not** return `knownRawValues` across the privacy boundary (intentionally avoiding exposing raw PII to the side panel / React state / logs / storage).
- Internal canary verification already executes inside `sanitizeObservation()` before returning `status: 'sanitized'` and `gatewayVerified: true`.
- To avoid passing raw PII into UI state, `privacy-bridge.ts` does **not** extract or cache raw values from `RawObservation`.

---

## 3. Verification Results

- `tsc --noEmit`: **PASS** (0 errors)
- `vitest run` (`tests/browser/**`): **PASS** (7 test files, 36/36 tests)
- `vitest run --config vitest.privacy.config.ts` (`tests/privacy/**`): **PASS** (4 test files, 24/24 tests)
- `wxt build`: **PASS** (`.output/chrome-mv3/`, 312.54 kB total, 766 ms)

---

## 4. Remaining Dependencies / Follow-ups

- Start the local backend (`server/index.ts`) with `GEMINI_API_KEY` or `OPENAI_API_KEY` configured for live AI responses (otherwise returns HTTP `503` by design).
- Align `DEFAULT_AGENT_API_URL` (`http://localhost:8787/api/agent`) with `server/index.ts` bind host (`127.0.0.1:8787`) if `localhost` resolves to `::1` on a host machine.
- Tighten `server/index.ts` CORS check (currently allows any `chrome-extension://` origin) and add an `AbortController` timeout in `server/services/ai-provider.ts`.
- Visual perception (screenshots / face redaction) remains disabled.
- Perform interactive Chrome loading via `chrome://extensions` → **Load unpacked** → `.output/chrome-mv3` against `demo/privacy-test-page.html`.
