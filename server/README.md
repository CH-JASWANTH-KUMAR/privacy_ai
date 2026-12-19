# AgentKavach Local AI Backend

Runs on Node.js 24+ using native TypeScript execution and `--env-file-if-exists=server/.env`.

## Setup

1. Copy the template environment file:
   ```bash
   cp server/.env.example server/.env
   ```
2. Generate a pairing token (never commit `server/.env`):
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Configure in `server/.env`:
   - `PRIVYAGENT_AUTH_TOKEN` — required Bearer pairing token for `POST /api/agent`
   - `AI_PROVIDER` — `gemini` (default) or `openai`
   - `GEMINI_API_KEY` or `OPENAI_API_KEY` — server-side only (Gemini uses `x-goog-api-key` header)
   - `ALLOWED_EXTENSION_IDS` — comma-separated Chrome extension IDs (no wildcards)
   - `ALLOW_LOCALHOST_CORS` — defaults to `false`; set `true` only if explicitly needed for local browser dev
   - `HOST` / `PORT` — defaults to `127.0.0.1:8787`
   - `AI_TIMEOUT_MS` — provider timeout (default `20000`, range `100..120000`)

4. Start the server:
   ```bash
   pnpm server:dev
   ```

## Endpoints

- `GET /health` — Returns `{ status, service, aiConfigured, authConfigured, modelLabel }` (never exposes secrets).
- `POST /api/agent` — Requires `Authorization: Bearer <PRIVYAGENT_AUTH_TOKEN>`, strict Zod `.strict()` schema (`task` + `SanitizedObservation`), and server-side privacy verification (`verifyOutgoingPayload`). Non-POST requests return `405`. Missing server token returns `503`. Invalid/missing Bearer token returns `401`. Unlisted `chrome-extension://` or localhost origins return `403`. Provider timeouts return `504`.

## Security Note

Local Bearer token pairing prevents casual unauthorized requests from unauthenticated local clients or other browser origins. It does **not** protect against a fully compromised host or a malicious process running with the same OS user privileges.
