# AgentKavach — Pre-Integration QA Checklist

**Branch:** `feat/browser-security-hardening`  
**Target:** Browser extension readiness prior to integrating Member 2's `lib/privacy/**` and `shared/contracts.ts`.

---

## 1. Automated Checks

- [x] `tsc --noEmit` passes with zero errors (strict mode, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`).
- [x] `vitest run` passes (**6 test files, 31/31 tests**).
- [x] `wxt build` succeeds cleanly (`.output/chrome-mv3/`, 290.97 kB total).
- [x] Generated `manifest.json` requests only least-privilege permissions: `["sidePanel", "activeTab", "scripting"]`.
- [x] Zero outbound `fetch` calls exist anywhere in `entrypoints/`, `components/`, or `lib/browser/`.

## 2. Manual Chrome Verification (Run Before Demo)

Because branded Google Chrome `156` ignores CLI `--load-extension` flags, verify interactively:

1. Run `pnpm build`.
2. Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `.output/chrome-mv3`.
3. Open `demo/privacy-test-page.html` (via a local static server such as `http://127.0.0.1:4173/demo/privacy-test-page.html` so `activeTab` works without `file://` opt-in).
4. Click the **AgentKavach** toolbar icon to open the side panel and grant `activeTab`.
5. Click **Scan Page** and confirm:
   - Header transitions `Idle → Scanning → Extracted → Sanitising → Engine Pending`.
   - Local extraction summary displays non-zero `Interactive`, `Headings`, and `Excluded fields` counts (including `password`, `hidden`, `file`, and `cc-number`).
   - Detection Results shows no fabricated counts.
   - Sanitised Preview remains locked (no raw PII displayed).
   - AI Assistant input remains disabled.
   - Screenshot Pipeline displays `Disabled`.
   - Activity Log contains metadata and codes only (no raw values, emails, phone numbers, card values, or query strings).
6. Switch to a `chrome://settings` tab and confirm the scan button is disabled with a clear restricted-page message.
7. Close a tab during scanning (or switch tabs without re-clicking the icon) and confirm a safe error message is shown.

## 3. Member 2 Integration Dependencies

1. Merge canonical `shared/contracts.ts` and replace mirror definitions in `lib/browser/contracts.ts` with re-exports.
2. Wire `sanitizeObservation(rawObservation)` and `sendSanitizedToAgent(task, sanitizedObservation)` into `lib/browser/privacy-bridge.ts` using `setPrivacyEngineAdapter(createPrivacyEngineAdapter({ ... }))`.
3. Ensure the privacy engine returns `gatewayVerified: true` *only* after outbound verification succeeds.
4. Keep `VISUAL_PERCEPTION_BOUNDARY.enabled === false` until local face detection and screenshot redaction are implemented and verified.
