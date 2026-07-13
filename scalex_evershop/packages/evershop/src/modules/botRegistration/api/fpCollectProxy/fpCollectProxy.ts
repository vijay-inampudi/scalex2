/**
 * GET /api/bot/fp-collect.js
 *
 * Proxies the browser fingerprint collector script from the bot-detector sidecar.
 * Serving it through EverShop means the script POSTs back to EverShop's own origin
 * (no cross-origin issues, cookie is set on EverShop's domain).
 */
import * as https from "https";
import * as http from "http";
import type { NextFunction } from "express";
import type { EvershopRequest } from "../../../../types/request.js";
import type { EvershopResponse } from "../../../../types/response.js";
import { OK, INTERNAL_SERVER_ERROR } from "../../../../lib/util/httpStatus.js";

const BOT_DETECTOR_BASE =
  (process.env["BOT_DETECTOR_URL"] ?? "https://localhost:3443").replace(/\/$/, "");

function fetchText(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.get(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: parsed.pathname,
        timeout: 3000,
        rejectUnauthorized: false,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => (body += chunk.toString()));
        res.on("end", () => resolve(body));
      }
    );
    req.on("timeout", () => { req.destroy(); reject(new Error("Timeout fetching fp-collect.js")); });
    req.on("error", reject);
  });
}

// Patch the collector script so it POSTs back to EverShop (same origin), not bot-detector
function patchScript(script: string): string {
  return script
    .replace(/["']\/api\/fp-submit["']/g, '"/api/bot/fp-submit"')
    .replace(/["']\/api\/fp-behavior["']/g, '"/api/bot/fp-behavior"');
}

let _cache: { script: string; cachedAt: number } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export default async (
  _request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const now = Date.now();
    if (!_cache || now - _cache.cachedAt > CACHE_TTL_MS) {
      const raw = await fetchText(`${BOT_DETECTOR_BASE}/api/fp-collect.js`);
      _cache = { script: patchScript(raw), cachedAt: now };
    }
    response.status(OK);
    response.setHeader("Content-Type", "application/javascript; charset=utf-8");
    response.setHeader("Cache-Control", "public, max-age=600");
    response.send(_cache.script);
  } catch (err) {
    console.warn("[fpCollectProxy] Could not fetch fp-collect.js:", (err as Error).message);
    response.status(OK);
    response.setHeader("Content-Type", "application/javascript; charset=utf-8");
    response.send("/* bot-detector unavailable - fingerprinting skipped */");
  }
};
