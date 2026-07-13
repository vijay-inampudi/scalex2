/**
 * botDetectionProxy - EverShop frontStore middleware (all routes)
 *
 * Calls the bot-detector sidecar's POST /api/detect endpoint with the
 * incoming visitor's IP + headers + cookies, then sets:
 *
 *   req.headers['x-is-bot'] = '1'   ? picked up by [botAuthenticate]botGate.ts
 *   (req as any).botScore = { isBot, confidence, classification, layers }
 *
 * If bot-detector is unreachable (down / timeout) the middleware fails OPEN
 * so EverShop continues normally. Configure BOT_DETECTOR_URL env var to
 * override the default https://localhost:3443.
 *
 * Ordering within EverShop's topological sort:
 *   - No explicit after/before declared ? runs after 'auth' and before 'notFound'
 *   - Alphabetically: botAuthenticate < botDetectionProxy < [botAuthenticate]botGate
 *   - botGate is the enforcement step; it reads x-is-bot set here.
 */

import * as https from 'https';
import * as http from 'http';
import type { NextFunction, Response } from 'express';
import type { EvershopRequest } from '../../../../../types/request.js';

// -- Configuration -------------------------------------------------------------

const BOT_DETECTOR_BASE =
  (process.env['BOT_DETECTOR_URL'] ?? 'https://localhost:3443').replace(/\/$/, '');

const TIMEOUT_MS = parseInt(process.env['BOT_DETECTOR_TIMEOUT_MS'] ?? '1500', 10);

/** Paths that are always skipped (static assets, health checks, etc.) */
const SKIP_PATHS = ['/favicon.ico', '/robots.txt', '/_next/', '/static/', '/public/'];

// -- Types ---------------------------------------------------------------------

interface DetectResponse {
  isBot: 0 | 1;
  confidence: number;
  classification: 'human' | 'bot' | 'unknown';
  matchedClient: string | null;
  layers: {
    headers: { classification: string; confidence: number; botScore: number };
    behavior: { classification: string; confidence: number; botScore: number };
    browser: { classification: string; confidence: number; botScore: number } | null;
  };
}

// -- Cookie parser helper ------------------------------------------------------

function parseCookies(cookieHeader: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  });
  return cookies;
}

// -- HTTP/HTTPS request helper -------------------------------------------------

function postJson(url: string, payload: string): Promise<DetectResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;

    const options: https.RequestOptions = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: TIMEOUT_MS,
      // Self-signed cert is acceptable for localhost sidecar communication
      rejectUnauthorized: false,
    };

    const req = lib.request(options, (res) => {
      let data = '';
      res.on('data', (chunk: Buffer) => (data += chunk.toString()));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data) as DetectResponse);
        } catch {
          reject(new Error(`bot-detector returned non-JSON: ${data.slice(0, 120)}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`bot-detector timeout after ${TIMEOUT_MS}ms`));
    });
    req.on('error', reject);

    req.write(payload);
    req.end();
  });
}

// -- Middleware ----------------------------------------------------------------

export default async function botDetectionProxy(
  request: EvershopRequest,
  _response: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Skip static/asset paths - no need to score every .css / .png
    const reqPath: string = request.path ?? '/';
    if (SKIP_PATHS.some((p) => reqPath.startsWith(p))) {
      return next();
    }

    // Extract IP (prefer X-Forwarded-For when behind a proxy)
    const ip: string =
      ((request.headers['x-forwarded-for'] as string) ?? '')
        .split(',')[0]
        .trim() ||
      request.socket?.remoteAddress ||
      'unknown';

    // Parse cookies from the Cookie header
    const cookieHeader = (request.headers['cookie'] as string) ?? '';
    const cookies = parseCookies(cookieHeader);

    // Build a clean header snapshot (strip hop-by-hop headers)
    const HOP_BY_HOP = new Set([
      'connection', 'keep-alive', 'proxy-authenticate',
      'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade',
    ]);
    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(request.headers)) {
      if (!HOP_BY_HOP.has(k.toLowerCase()) && v !== undefined) {
        headers[k] = v as string | string[];
      }
    }

    const payload = JSON.stringify({
      ip,
      headers,
      cookies,
      method: request.method,
      path: reqPath,
    });

    const result = await postJson(`${BOT_DETECTOR_BASE}/api/detect`, payload);

    // Attach score to request for downstream use (e.g. custom route handlers)
    (request as unknown as Record<string, unknown>).botScore = result;

    // Set the header that botGate.ts reads
    if (result.isBot === 1) {
      request.headers['x-is-bot'] = '1';
    }
  } catch (err: unknown) {
    // Fail-open: log a warning and let the request through
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[botDetectionProxy] Skipping - bot-detector unreachable: ${msg}`);
  }

  next();
}
