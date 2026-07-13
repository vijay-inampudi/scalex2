/**
 * POST /api/bot/fp-submit
 *
 * Proxies the browser environment fingerprint submission to the bot-detector
 * sidecar. Relays the Set-Cookie header (fp_session) so the cookie is issued
 * on EverShop domain instead of bot-detector domain. This way botDetectionProxy
 * can read fp_session from the EverShop cookie jar on subsequent requests.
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
  body: string
): Promise<{ status: number; headers: Record<string, string | string[]>; body: string }> {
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
        },
        timeout: 3000,
        rejectUnauthorized: false,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk: Buffer) => (data += chunk.toString()));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 200,
            headers: res.headers as Record<string, string | string[]>,
            body: data,
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Timeout"));
    });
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
    const upstream = await proxyPost(`${BOT_DETECTOR_BASE}/api/fp-submit`, body);

    // Relay Set-Cookie (fp_session) -?" rewrite so cookie lives on EverShop domain
    const setCookie = upstream.headers["set-cookie"];
    if (setCookie) {
      const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
      const patched = cookies.map((c) =>
        c.replace(/;\s*Domain=[^;]*/gi, "").replace(/;\s*Secure/gi, "")
      );
      response.setHeader("Set-Cookie", patched);
    }

    response.status(upstream.status);
    response.setHeader("Content-Type", "application/json");
    response.send(upstream.body);
  } catch (err) {
    console.warn("[fpSubmitProxy] bot-detector unreachable:", (err as Error).message);
    // Return 200 so browser does not retry -?" fingerprinting is best-effort
    response.status(200).json({ ok: false, reason: "bot_detector_unavailable" });
  }
};