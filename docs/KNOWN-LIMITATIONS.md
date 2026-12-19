# AgentKavach — Known Limitations

1. **Regex-heuristic PII detection (`lib/privacy/detect-pii.ts`):** Detects `email`, `phone`, `pan`, `aadhaar` (leading digit `[2-9]`), Luhn-valid `credit_card`, `upi`, and `ifsc`. Does **not** detect person names, street addresses, dates of birth, or non-Luhn synthetic card numbers.
2. **Visual perception disabled:** Screenshot capture, face detection (e.g., MediaPipe), and screenshot redaction are intentionally disabled until a verified local visual redaction pipeline exists.
3. **Browser DOM coverage:** Cross-origin iframes, closed Shadow DOM roots, `<canvas>`, `<svg>`, `<video>`, `<audio>`, and PDFs are excluded from DOM extraction.
4. **`activeTab` switching:** Clicking the toolbar icon grants temporary access only to that active tab; switching tabs requires clicking the AgentKavach icon on the new tab before scanning.
5. **Local backend threat model:** Bearer pairing token auth protects against casual unauthorized local/browser callers but does not protect against a fully compromised host or malicious process running with the same OS user privileges.
6. **Live AI verification:** External provider responses (Gemini/OpenAI) require a user-supplied API key in `server/.env` and were not invoked in this automated run.
7. **Live Chrome extension loading:** Google Chrome `156` ignores CLI `--load-extension`; interactive manual verification via `chrome://extensions` → **Load unpacked** is required.
