/**
 * Bot Detection Server — Layers 1, 2, 3
 *
 * Port 3443 — Standard HTTPS (Express)
 * Port 3444 — Raw TCP fingerprint collector
 *
 * Detection layers:
 *   Layer 1  — TLS fingerprint (JA3/JA4)
 *   Layer 2a — HTTP header consistency
 *   Layer 2b — Behavioral/timing analysis
 *   Layer 3  — Browser environment (canvas, WebGL, navigator APIs)
 *
 * Layer 3 integration:
 *   1. Any page includes <script src="/api/fp-collect.js" defer></script>
 *   2. Script POSTs browser signals to POST /api/fp-submit
 *   3. Server stores result in MongoDB, sets fp_session cookie
 *   4. Detection middleware reads cookie on every subsequent request
 *      and includes Layer 3 in combined score
 */

import * as fs from "fs";
import * as net from "net";
import * as https from "https";
import * as path from "path";
import express, { Request, Response } from "express";

import { connectDB } from "./db/connection";
import { parseClientHello } from "./fingerprint/tlsParser";
import { computeJA3 } from "./fingerprint/ja3";
import { computeJA4 } from "./fingerprint/ja4";
import { FingerprintResult } from "./fingerprint/engine";
import {
  makeDetectionMiddleware,
  isLikelyBot,
  getBotDetection,
  detectFromPayload,
} from "./middleware/detectionMiddleware";

import { layer3Router } from "./layer3/layer3Routes";

const fingerprintByIP = new Map<string, FingerprintResult>();

const app = express();
app.use(express.json());

// ── Simple cookie parser (no npm dep required) ────────────────────────────────
// Parses Cookie header into req.cookies object
app.use((req: any, _res: Response, next: Function) => {
  req.cookies = {};
  const header = req.headers.cookie ?? "";
  header.split(";").forEach((part: string) => {
    const [k, ...v] = part.trim().split("=");
    if (k) req.cookies[k.trim()] = decodeURIComponent(v.join("="));
  });
  next();
});

// ── CORS — allow EverShop (or any localhost consumer) to call /api/detect ─────────
const ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  // Add more EverShop origins here if needed (e.g. staging URL)
];

app.use((req: Request, res: Response, next: Function) => {
  const origin = req.headers["origin"] as string | undefined;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
  } else {
    // Allow all origins for non-browser server-to-server calls (no Origin header)
    if (!origin) res.setHeader("Access-Control-Allow-Origin", "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Cookie, Authorization"
  );
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

// ── Detection middleware (all layers) ────────────────────────────────────────────
app.use(makeDetectionMiddleware(fingerprintByIP));

// ── Layer 3 routes ────────────────────────────────────────────────────────────
app.use("/api", layer3Router);

// ─── /api/detect — Programmatic detection endpoint (called by EverShop proxy) ──
/**
 * POST /api/detect
 * Body: { ip, headers, cookies?, method?, path? }
 * Response: { isBot: 0|1, confidence, classification, matchedClient, layers }
 *
 * Called by EverShop's botDetectionProxy middleware on every incoming request.
 * Runs Layers 2a (header analysis) + 2b (behavioral) + 3 (browser fingerprint
 * cookie). Layer 1 TLS is omitted — EverShop sends plain HTTP.
 */
app.post("/api/detect", async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as {
      ip?: string;
      headers?: Record<string, string | string[]>;
      cookies?: Record<string, string>;
      method?: string;
      path?: string;
    };

    const ip = body.ip ?? (req.socket?.remoteAddress ?? "unknown");
    const headers = body.headers ?? {};
    const cookies = body.cookies ?? {};
    const method = body.method ?? "GET";
    const urlPath = body.path ?? "/";

    const result = await detectFromPayload(ip, headers, cookies, method, urlPath);
    console.log(`[Detection] ${method} ${urlPath} from ${ip} -> isBot: ${result.isBot} (confidence: ${Math.round(result.confidence * 100)}%)`);
    res.json(result);
  } catch (err) {
    console.error("[/api/detect] Error:", err);
    // Fail-open: return unknown so EverShop doesn't block on our errors
    res.status(500).json({
      isBot: 0,
      confidence: 0,
      classification: "unknown",
      matchedClient: null,
      error: "detection_error",
    });
  }
});

// ─── Raw TCP Fingerprint Collector (port 3444) ────────────────────────────────

function startFingerprintCollector(): void {
  const collector = net.createServer((socket: net.Socket) => {
    const ip = socket.remoteAddress ?? "";
    socket.once("data", (chunk: Buffer) => {
      try {
        const parsed = parseClientHello(chunk);
        if (parsed) {
          const ja3 = computeJA3(parsed);
          const ja4 = computeJA4(parsed);
          fingerprintByIP.set(ip, {
            ja3,
            ja4,
            parsedHello: parsed,
            computedAt: new Date(),
            fromCache: false,
          });
          console.log(`[Collector] ${ip} -> JA4: ${ja4.fingerprint}`);
        }
      } catch (e) {
        console.error("[Collector] parse error:", e);
      }
      socket.destroy();
    });
    socket.on("error", () => {});
  });
  collector.listen(3444, () => console.log("[Collector] Raw TCP on :3444"));
}

// ─── Startup ──────────────────────────────────────────────────────────────────

async function startServer(): Promise<void> {
  await connectDB();

  const certsDir = path.join(__dirname, "..", "certs");
  const keyPath = path.join(certsDir, "server.key");
  const certPath = path.join(certsDir, "server.crt");

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    console.error(
      "[Server] Certs not found — run: node scripts/generateCerts.js"
    );
    process.exit(1);
  }

  const server = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    app
  );

  const PORT = parseInt(process.env.PORT ?? "3443", 10);
  server.listen(PORT, () => {
    console.log(`\n[Bot-Detector] HTTPS on https://localhost:${PORT}`);
    console.log(`\n[API Routes]`);
    console.log(`  POST /api/detect         -- Score a request (isBot 0|1) -- called by EverShop`);
    console.log(`  GET  /api/fp-collect.js  -- Browser fingerprint collector script`);
    console.log(`  POST /api/fp-submit      -- Receive browser fingerprint (Phase 1)`);
    console.log(`  POST /api/fp-behavior    -- Receive behavioral signals  (Phase 2)`);
    console.log(`  GET  /fingerprint        -- TLS fingerprint debug (JSON)`);
    console.log(`  GET  /detection          -- Full layer breakdown debug (JSON)\n`);
  });

  startFingerprintCollector();
}

startServer().catch((err) => {
  console.error("[Server] Fatal:", err);
  process.exit(1);
});

export { app };
