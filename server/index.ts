import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { handleAgentRequest } from './routes/agent';
import { createEnvAiProvider, type AiProvider } from './services/ai-provider';

const MAX_BODY_BYTES = 1_048_576; // 1 MB
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8787;

/**
 * NOTE ON CORS:
 * CORS is strictly a browser-side origin policy. It is NOT authentication and
 * does NOT protect this local server against arbitrary local processes.
 */
export interface ServerOptions {
  port?: number;
  host?: string;
  /** Exact allowed origins (e.g. "chrome-extension://<id>" or "http://127.0.0.1:5173"). */
  allowedOrigins?: string[];
  /** Explicit Chrome extension IDs (32-char a-p IDs or dev IDs). Never wildcarded. */
  allowedExtensionIds?: string[];
  /** Whether to permit http://localhost and http://127.0.0.1 dev origins. Defaults to true unless ALLOW_LOCALHOST_CORS=false. */
  allowLocalhostOrigins?: boolean;
  aiProvider?: AiProvider;
}

function parseCsvEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function buildAllowedOriginSet(options: ServerOptions): Set<string> {
  const allowed = new Set<string>();

  const explicitOrigins = options.allowedOrigins ?? parseCsvEnv(process.env.ALLOWED_ORIGINS);
  for (const origin of explicitOrigins) {
    allowed.add(origin);
  }

  const extensionIds =
    options.allowedExtensionIds ?? parseCsvEnv(process.env.ALLOWED_EXTENSION_IDS);
  for (const id of extensionIds) {
    const normalized = id.replace(/^chrome-extension:\/\//i, '').replace(/\/+$/, '');
    if (/^[a-p]{32}$/i.test(normalized) || /^[a-z0-9_-]{8,64}$/i.test(normalized)) {
      allowed.add(`chrome-extension://${normalized}`);
    }
  }

  return allowed;
}

function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: Set<string>,
  allowLocalhostOrigins: boolean,
): boolean {
  if (!origin) return true; // Non-browser clients (curl, server tests) omit Origin.
  if (allowedOrigins.has(origin)) return true;

  // Reject unconfigured chrome-extension:// origins explicitly (no wildcarding).
  if (origin.startsWith('chrome-extension://')) {
    return false;
  }

  if (allowLocalhostOrigins) {
    try {
      const parsed = new URL(origin);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

function applyCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: Set<string>,
  allowLocalhostOrigins: boolean,
): boolean {
  const origin = req.headers.origin;
  if (!isOriginAllowed(origin, allowedOrigins, allowLocalhostOrigins)) {
    return false;
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  return true;
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        reject(new Error('EMPTY_BODY'));
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });

    req.on('error', () => {
      reject(new Error('READ_ERROR'));
    });
  });
}

export function createAgentServer(options: ServerOptions = {}): Server {
  const allowedOrigins = buildAllowedOriginSet(options);
  const allowLocalhostOrigins =
    options.allowLocalhostOrigins ?? process.env.ALLOW_LOCALHOST_CORS !== 'false';
  const aiProvider = options.aiProvider ?? createEnvAiProvider();

  return createServer(async (req, res) => {
    const corsOk = applyCorsHeaders(req, res, allowedOrigins, allowLocalhostOrigins);
    if (!corsOk) {
      sendJson(res, 403, { error: 'Origin not allowed by CORS policy.' });
      return;
    }

    const method = req.method ?? 'GET';
    const pathname = (req.url ?? '/').split('?')[0];

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: 'privyagent-backend',
        aiConfigured: aiProvider.isConfigured,
        modelLabel: aiProvider.modelLabel,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/agent') {
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        const code = err instanceof Error ? err.message : 'INVALID_JSON';
        if (code === 'PAYLOAD_TOO_LARGE') {
          sendJson(res, 413, { error: 'Request payload exceeds the 1 MB limit.' });
          return;
        }
        sendJson(res, 400, { error: 'Request body must be valid JSON.' });
        return;
      }

      const result = await handleAgentRequest(body, aiProvider);
      sendJson(res, result.status, result.body);
      return;
    }

    sendJson(res, 404, { error: 'Not found.' });
  });
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  const host = process.env.HOST ?? DEFAULT_HOST;
  const server = createAgentServer({ port, host });
  server.listen(port, host, () => {
    console.log(`PrivyAgent AI backend listening on http://${host}:${port}`);
  });
}
