/**
 * POST /api/bot/fp-behavior
 *
 * Proxies the Phase 2 behavioral signals (mouse/scroll/timing) to bot-detector.
 * These are sent by fp-collect.js ~5 seconds after page load.
 */
import * as https from "https";
import * as http from "http";
import type { NextFunction } from "express";
import type { EvershopRequest } from "../../../../types/request.js";
import type { EvershopResponse } from "../../../../types/response.js";

const BOT_DETECTOR_BASE =
  (process.env["BOT_DETECTOR_URL"] ?? "https://localhost:3443").replace(/\/$/, "");

function proxyPost(
  url: string,
  body: string,
  cookie: string | undefined
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: parsed.pathname,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 3000,
        rejectUnauthorized: false,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk: Buffer) => (data += chunk.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 200, body: data }));
      }
    );
    req.on("timeout", () => { req.destroy(); reject(new Error("Timeout")); });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

export default async (
  request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const body = JSON.stringify(request.body ?? {});
    // Forward the browser's Cookie header so the detector can find the
    // fp_session set during Phase 1 (fp-submit) and attach Phase 2 data to it.
    const cookie = request.headers["cookie"] as string | undefined;
    const upstream = await proxyPost(`${BOT_DETECTOR_BASE}/api/fp-behavior`, body, cookie);
    response.status(upstream.status);
    response.setHeader("Content-Type", "application/json");
    response.send(upstream.body);
  } catch (err) {
    console.warn("[fpBehaviorProxy] bot-detector unreachable:", (err as Error).message);
    response.status(200).json({ ok: false, reason: "bot_detector_unavailable" });
  }
};