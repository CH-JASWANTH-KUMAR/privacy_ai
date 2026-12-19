# AgentKavach — Browser Security Test Report

**Branch:** `feat/browser-security-hardening`  
**Date:** 2026-12-19  
**Test Runner:** Vitest `5.1.2` (`jsdom` environment)  
**Type Checker:** TypeScript `5.9.3` (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`)  
**Bundler:** WXT `0.21.5` (Vite `8.4.4`)

---

## 1. Command Results

| Command | Result | Notes |
| --- | --- | --- |
| `./node_modules/.bin/tsc --noEmit` | **PASS** | 0 errors |
| `./node_modules/.bin/vitest run` | **PASS** | 6 test files, 31/31 tests passed in 1.53 s |
| `./node_modules/.bin/wxt build` | **PASS** | Built `.output/chrome-mv3/` in 809 ms (290.97 kB total) |

---

## 2. Test Suite Coverage

| Test File | Tests | Verified Guarantees |
| --- | ---: | --- |
| `tests/browser/extract.test.ts` | 8 | Structured extraction, opaque element IDs, zero `.value` reads on `password`/`hidden`/`file`/`cc-number`, script/style/hidden/`aria-hidden`/`iframe` exclusion, rescan invalidation, text truncation, `MAX_INTERACTIVE_ELEMENTS` cap, dynamic DOM rescan, zero `console.log` / storage writes |
| `tests/browser/actions.test.ts` | 8 | `http:`/`https:` URL allowlist, unsafe scheme & credential rejection, action-shape guard (no eval/selectors), stale document & tab mismatch rejection, removed/disabled/mutated element rejection, high-impact & submit-input blocking, safe `click` & bounded `scroll`, SPA `pushState` stale-route rejection, `javascript:` anchor blocking |
| `tests/browser/privacy-bridge.test.ts` | 4 | Default `integration_pending` state locks AI requests, connected adapter routes sanitized observations only, blocks unverified/blocked results, fails closed when engine throws, screenshot pipeline disabled |
| `tests/browser/security-egress.test.ts` | 3 | Zero `fetch` calls during extraction/pending/blocked/error flows (mocked `globalThis.fetch` spy), password/hidden values absent from serialized observations, only `SanitizedObservation` (never `RawObservation`) dispatched to `sendSanitizedToAgent` |
| `tests/browser/reliability.test.ts` | 6 | `vbscript:`/`blob:`/control-char/oversized URL rejection, `redactSensitiveMetadata()` strips credentials/query params/emails/long numeric tokens, `isTabClosedError()` & `isPermissionError()` classification, `withTimeout()` timeout handling, strict `isValidBackgroundRequest()` / `isValidContentRequest()` guards, empty page extraction |
| `tests/browser/tab-manager.test.ts` | 2 | `classifyTabUrl()` permits `http:`/`https:` and restricts `chrome://`, `chrome-extension://`, `about:`, `file://`, Chrome Web Store, and missing URLs |

**Total:** 31 / 31 passing.

---

## 3. Build Size & Performance Observations

- `manifest.json`: 574 B
- `background.js`: 9.74 kB
- `content-scripts/content.js`: 23.09 kB
- `chunks/sidepanel-*.js`: 239.47 kB
- `assets/sidepanel-*.css`: 8.38 kB
- Total production bundle: **290.97 kB**
- DOM extraction bounds (`MAX_VISIBLE_TEXT_CHARS = 24,000`, `MAX_DOM_NODES_VISITED = 15,000`, `MAX_HEADINGS = 60`, `MAX_INTERACTIVE_ELEMENTS = 200`, `MAX_FIELD_VALUE_CHARS = 500`) plus the per-scan `WeakMap` ancestor-visibility cache prevent unbounded `getComputedStyle` traversal on large pages.

---

## 4. Remaining Limitations

- Live interactive Chrome loading (`chrome://extensions` → **Load unpacked**) was not automated in this session because Google Chrome `156` ignores CLI `--load-extension`.
- Live end-to-end privacy redaction and gateway verification cannot be executed until Member 2 merges `lib/privacy/**` and `shared/contracts.ts`.
- Visual perception (screenshots / face redaction) remains intentionally disabled.
