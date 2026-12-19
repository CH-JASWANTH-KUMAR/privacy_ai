# PrivyAgent — Browser Extension Foundation

> **Your browser. Your data. Your control.**

CH-23 (SHORE Hackathon) — Member 1 branch: `feat/extension-client`

PrivyAgent is a privacy-preserving Chrome Manifest V3 browser extension built with **WXT**, **React**, and **TypeScript (strict)**. It observes the active webpage locally, excludes sensitive form fields before reading values, assigns opaque temporary element IDs in memory, routes observations through a strict privacy-engine integration boundary, and validates all proposed browser actions before execution.

---

## Architecture

```text
Chrome Webpage
       |
       v
Content Script (runtime-injected via activeTab + scripting)
       |
       v
Local Page Observation (lib/browser/extract.ts)
  - In-memory only (no storage, no logs, no network calls)
  - Opaque temporary element IDs (element_01, ...)
  - Excludes password / hidden / file / sensitive-autocomplete values before access
       |
       v
Privacy Integration Boundary (lib/browser/privacy-bridge.ts)
  - Pending until Member 2 merges lib/privacy/**
  - Fail-closed: no fake detections, no raw-data fallback
       |
       v
Sanitised Observation (gatewayVerified === true required)
       |
       v
Extension Side Panel (entrypoints/sidepanel/App.tsx)
       |
       v
AI Integration (locked until privacy verification passes)
       |
       v
Local Action Validation & Execution (action-validator.ts / action-executor.ts)
  - Restricted action set: click | scroll | navigate
  - Explicit user approval required
```

---

## File Ownership

Created/maintained on `feat/extension-client`:
- `entrypoints/` — `background.ts`, `content.ts`, `sidepanel/{index.html,main.tsx,App.tsx,style.css}`
- `components/` — `AppHeader`, `ScanButton`, `PrivacyStatus`, `DetectionResults`, `SanitizedPreview`, `AgentChat`, `ActionApproval`, `ActivityLog`
- `lib/browser/` — `contracts.ts`, `extract.ts`, `messaging.ts`, `tab-manager.ts`, `privacy-bridge.ts`, `action-validator.ts`, `action-executor.ts`
- `tests/browser/` — Vitest unit tests using synthetic webpages

Not created or modified by this branch (owned by Member 2):
- `shared/contracts.ts`
- `lib/privacy/**`
- `server/**`
- `tests/privacy/**`

---

## Shared Contracts & Privacy Engine Integration (Dependencies on Member 2)

Because this repository was bootstrapped from an empty folder, `shared/contracts.ts` and `lib/privacy/**` do not exist yet.

1. **Contract mirror**: `lib/browser/contracts.ts` defines the browser-side TypeScript interfaces (`RawObservation`, `SanitizedObservation`, `PrivacyResult`, `AgentResponse`, `AgentAction`, etc.). Once Member 2 merges `shared/contracts.ts`, replace those definitions with re-exports from `../../shared/contracts`.
2. **Privacy engine hookup**: Member 2's engine can be wired into `lib/browser/privacy-bridge.ts` without changing UI components:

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

Until connected, the extension explicitly reports `Engine Pending`, withholds raw previews, fabricates zero detection counts, keeps AI chat locked, and keeps screenshot capture disabled.

---

## Security & Least-Privilege Permissions

Generated Manifest V3 permissions (`.output/chrome-mv3/manifest.json`):
- `sidePanel`
- `activeTab`
- `scripting`

No `<all_urls>` host permissions, cookies, browsing history, or storage permissions are requested.

---

## Known Limitations

- **Active-tab switching**: Because `activeTab` grants temporary permission only to the tab where the user clicked the PrivyAgent toolbar icon, switching to another tab requires clicking the toolbar icon again on that tab before scanning.
- **Cross-origin iframes**: Skipped cleanly; content inside cross-origin iframes is not extracted.
- **Shadow DOM**: Closed and nested Shadow DOM roots are not traversed in this foundation pass.
- **Canvas, PDFs, media**: Excluded from text extraction (`<canvas>`, `<svg>`, `<object>`, `<embed>`, `<video>`, `<audio>`).
- **Dynamic SPAs**: Single-page applications that mutate DOM nodes after scanning invalidate element identity checks; rescan before approving actions.
- **Visual perception (screenshots)**: Disabled in `lib/browser/privacy-bridge.ts` until local face detection and screenshot redaction are implemented and verified in `lib/privacy/**`.
- **Restricted browser URLs**: `chrome://`, `chrome-extension://`, `edge://`, `about:`, and Chrome Web Store pages cannot be scanned.

---

## Local Development

Install dependencies (using `pnpm`):
```bash
pnpm install
```

Type-check:
```bash
pnpm compile
```

Run browser-logic tests:
```bash
pnpm test
```

Build the production Chrome MV3 extension:
```bash
pnpm build
```

Run the WXT dev server:
```bash
pnpm dev
```

### Loading the Extension in Chrome

1. Run `pnpm build` (outputs `.output/chrome-mv3/`).
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select `.output/chrome-mv3/`.
5. Navigate to any `http://` or `https://` page and click the **PrivyAgent** toolbar icon to open the side panel and grant `activeTab` access.
6. Click **Scan Page** to execute local structured extraction.
