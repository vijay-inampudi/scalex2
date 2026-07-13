import type { Response } from 'express';
import type { EvershopRequest } from '../../../types/request.js';

interface UnauthorizedOptions {
  botName?: string;
  actionCode?: string;
  redirectPath?: string;
  statusCode?: number;
}

/**
 * One consistent "Access Denied" response for every block decision, called
 * from both the page-region (botGate.ts) and api-region
 * (enforceBotAuthorization.ts) enforcement hooks — a bot (or a human testing
 * it) always gets the same clear, specific "why", not a generic 403.
 */
export function sendUnauthorizedResponse(
  request: EvershopRequest,
  response: Response,
  reason: string,
  options: UnauthorizedOptions = {}
): void {
  const { botName, actionCode, redirectPath, statusCode = 403 } = options;
  response.status(statusCode);

  const wantsJson =
    (request.headers['accept'] ?? '').includes('application/json') ||
    (request.headers['content-type'] ?? '').includes('application/json') ||
    request.path.startsWith('/api/');

  if (wantsJson) {
    response.json({
      error: {
        status: statusCode,
        decision: 'block',
        actionCode: actionCode ?? null,
        message: reason
      }
    });
    return;
  }

  response.send(`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><title>Access Denied</title>
<style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8f8f8}
.box{max-width:520px;padding:2rem;background:#fff;border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,.08);text-align:center}
h1{color:#c0392b;margin:0 0 .5rem}p{color:#555;margin:.5rem 0}.reason{color:#333;background:#f3f4f6;border-radius:6px;padding:.6rem .8rem;font-size:.9rem;text-align:left}.btn{display:inline-block;margin-top:1rem;padding:.6rem 1.4rem;background:#2563eb;color:#fff;border-radius:6px;text-decoration:none;font-size:.9rem}
</style></head><body><div class="box">
<h1>🤖 Bot Access Denied</h1>
${botName ? `<p>Bot: <strong>${botName}</strong></p>` : ''}
${actionCode ? `<p>Attempted action: <code>${actionCode}</code></p>` : ''}
<p class="reason">${reason}</p>
${redirectPath ? `<a class="btn" href="${redirectPath}">Register your bot</a>` : ''}
</div></body></html>`);
}
