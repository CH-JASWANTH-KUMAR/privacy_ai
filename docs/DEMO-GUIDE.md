# AgentKavach — Demo Guide

1. **Install & build:**
   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   ```
2. **Configure & start backend:**
   ```bash
   cp server/.env.example server/.env
   # Set PRIVYAGENT_AUTH_TOKEN, GEMINI_API_KEY (or OPENAI_API_KEY), and ALLOWED_EXTENSION_IDS
   pnpm server:dev
   ```
   Verify readiness:
   ```bash
   curl http://127.0.0.1:8787/health
   ```
3. **Load extension in Chrome:**
   - Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `.output/chrome-mv3`.
   - Copy the assigned Extension ID into `ALLOWED_EXTENSION_IDS` in `server/.env` and restart `pnpm server:dev`.
4. **Serve the synthetic fixture:**
   ```bash
   python3 -m http.server 4173 --bind 127.0.0.1 --directory demo
   ```
   Open `http://127.0.0.1:4173/privacy-test-page.html`.
5. **Pair & run workflow:**
   - Click the **AgentKavach** toolbar icon to open the side panel and grant `activeTab`.
   - Paste `PRIVYAGENT_AUTH_TOKEN` into **Local Backend Pairing** and click **Pair** (stored strictly in memory; input clears immediately).
   - Click **Scan Page** and confirm:
     - Status moves `Idle → Scanning → Extracted → Sanitising → Sanitised`.
     - Detection Results shows real counts for email, phone, PAN, Aadhaar, UPI, and sensitive fields.
     - Sanitised Preview shows placeholders (`[EMAIL_1]`, `[PHONE_1]`, etc.) — no raw PII.
   - Enter a safe task (e.g. `Summarize the page and suggest saving the draft`) and click **Send Sanitised Request**.
   - Open Chrome DevTools → **Network** on the side panel and inspect the `POST /api/agent` payload to confirm no raw observation, password, hidden token, or unredacted PII leaves the browser.
   - Review the proposed action in **Action Approval Required** and test both **Reject** and **Approve & Execute** (and verify high-impact buttons like `Pay Now` / `Delete Account` are blocked).
