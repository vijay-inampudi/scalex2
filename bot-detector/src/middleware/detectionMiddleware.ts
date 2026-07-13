/**
 * Unified Bot Detection Middleware — Layers 1, 2, 3
 *
 * Runs on every request. Produces req.botDetection with a combined verdict
 * from all available detection layers.
 *
 * Layer 3 (browser environment) is looked up via the fp_session cookie.
 * The cookie is set by POST /api/fp-submit after the client-side JS runs.
 * On the first request before JS has executed, Layer 3 is null (scores
 * weight-redistributed to Layers 1+2). On every subsequent request within
 * the 4-hour session, Layer 3 is included in the combined score.
 *
 * Two middleware factory variants:
 *
 *   detectionMiddleware          — Architecture A (Node terminates TLS directly)
 *   makeDetectionMiddleware(map) — Architecture B (your two-port setup)
 */

import * as tls from "tls";
import * as https from "https";
import { Request, Response, NextFunction, RequestHandler } from "express";

import {
  attachFingerprintCapture,
  getSocketFingerprint,
  FingerprintResult,
  SocketWithFingerprint,
} from "../fingerprint/engine";
import { scoreFingerprint, ScoringResult } from "../db/scoringService";
import { analyzeHeaders, HeaderAnalysisResult } from "../layer2/headerAnalyzer";
import {
  analyzeBehavior,
  BehaviorAnalysisResult,
} from "../layer2/behaviorAnalyzer";
import { combineScores, CombinedScore } from "../layer2/scoresCombiner";
import { BrowserAnalysisResult } from "../layer3/browserAnalyzer";
import { BrowserFingerprintSession } from "../db/schemasLayer3";
import { RequestObservation } from "../db/schemasLayer2";
import { isDBConnected } from "../db/connection";

// ─── Type augmentation ────────────────────────────────────────────────────────

export interface BotDetectionResult {
  combined: CombinedScore;
  layers: {
    tls: {
      classification: string;
      confidence: number;
      matchedClient: string | null;
      ja3: string | null;
      ja4: string | null;
    } | null;
    headers: HeaderAnalysisResult;
    behavior: BehaviorAnalysisResult;
    browser: BrowserAnalysisResult | null;
  };
  meta: {
    ip: string;
    ja4: string | null;
    processedAt: Date;
    layer3Available: boolean;
  };
}

declare global {
  namespace Express {
    interface Request {
      botDetection?: BotDetectionResult;
      tlsFingerprint?: {
        fingerprint: {
          ja3: { hash: string; rawString: string };
          ja4: { fingerprint: string };
        };
        scoring: {
          classification: string;
          confidence: number;
          matchedClient: string | null;
        };
      };
    }
  }
}

// ─── Server hook (Architecture A only) ───────────────────────────────────────

export function setupTLSFingerprintCapture(server: https.Server): void {
  server.on("connection", (socket) => {
    attachFingerprintCapture(socket as SocketWithFingerprint);
  });
  console.log("[Detection] TLS ClientHello capture hook installed");
}

// ─── Layer 3 cookie lookup ────────────────────────────────────────────────────

async function lookupBrowserFingerprint(
  req: Request
): Promise<BrowserAnalysisResult | null> {
  if (!isDBConnected()) return null;

  // Read cookie — supports both cookie-parser middleware and raw header parsing
  let token: string | undefined;

  if (req.cookies?.fp_session) {
    token = req.cookies.fp_session;
  } else {
    // Parse manually if cookie-parser is not installed
    const cookieHeader = req.headers.cookie ?? "";
    const match = cookieHeader.match(/(?:^|;\s*)fp_session=([^;]+)/);
    token = match?.[1];
  }

  if (!token) return null;

  try {
    const session = await BrowserFingerprintSession.findOne(
      { sessionToken: token },
      {
        classification: 1,
        confidence: 1,
        botScore: 1,
        botSignals: 1,
        humanSignals: 1,
        webdriverPresent: 1,
        webglRenderer: 1,
        definitiveReason: 1,
      },
      { lean: true }
    );

    if (!session) return null;

    // Reconstruct a BrowserAnalysisResult from stored data
    const result: BrowserAnalysisResult = {
      classification: session.classification,
      confidence: session.confidence,
      botScore: session.botScore,
      definitive: (session.botSignals ?? []).some((s: string) =>
        [
          "webdriver_true",
          "webgl_headless_renderer",
          "bot_globals_present",
        ].includes(s)
      ),
      definitiveReason: null,
      behavioralScored: false,
      signals: [
        ...(session.botSignals ?? []).map((name: string) => ({
          name,
          weight: -0.5,
          detail: name,
        })),
        ...(session.humanSignals ?? []).map((name: string) => ({
          name,
          weight: 0.3,
          detail: name,
        })),
      ],
    };

    // Restore definitiveReason if applicable
    if (result.definitive) {
      if ((session.botSignals ?? []).includes("webdriver_true"))
        result.definitiveReason = "webdriver_flag_set";
      else if ((session.botSignals ?? []).includes("webgl_headless_renderer"))
        result.definitiveReason = "headless_webgl_renderer";
      else if ((session.botSignals ?? []).includes("bot_globals_present"))
        result.definitiveReason = "bot_globals_detected";
    }

    return result;
  } catch {
    return null;
  }
}

// ─── Core detection logic ─────────────────────────────────────────────────────

async function runDetection(
  req: Request,
  preloadedFingerprint: FingerprintResult | null
): Promise<BotDetectionResult> {
  const startedAt = new Date();

  const ip =
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    "unknown";

  // ── Layer 1: TLS ─────────────────────────────────────────────────────────
  let fingerprintResult: FingerprintResult | null = preloadedFingerprint;
  if (!fingerprintResult) {
    const socket = req.socket as tls.TLSSocket;
    fingerprintResult = socket ? getSocketFingerprint(socket) : null;
  }

  let tlsScoring: ScoringResult | null = null;
  let ja4: string | null = null;

  if (fingerprintResult) {
    ja4 = fingerprintResult.ja4.fingerprint;
    tlsScoring = await scoreFingerprint(
      fingerprintResult.ja3.hash,
      fingerprintResult.ja4.fingerprint
    );
    req.tlsFingerprint = {
      fingerprint: {
        ja3: {
          hash: fingerprintResult.ja3.hash,
          rawString: fingerprintResult.ja3.rawString,
        },
        ja4: { fingerprint: fingerprintResult.ja4.fingerprint },
      },
      scoring: {
        classification: tlsScoring.classification,
        confidence: tlsScoring.confidence,
        matchedClient: tlsScoring.matchedClient,
      },
    };
  }

  // ── Layer 2a: Headers (sync) ──────────────────────────────────────────────
  const headerResult: HeaderAnalysisResult = analyzeHeaders(
    req.headers,
    req.method,
    req.path
  );

  // ── Layer 2b: Behavior (async) ────────────────────────────────────────────
  const behaviorResult: BehaviorAnalysisResult = await analyzeBehavior(
    ip,
    req.path,
    req.headers["user-agent"] ?? null,
    req.headers["referer"] ?? null,
    (req.headers["sec-fetch-site"] as string) ?? null
  );

  // ── Layer 3: Browser environment (cookie lookup) ──────────────────────────
  const browserResult: BrowserAnalysisResult | null =
    await lookupBrowserFingerprint(req);

  // ── Combine all layers ────────────────────────────────────────────────────
  const combined: CombinedScore = combineScores(
    tlsScoring,
    headerResult,
    behaviorResult,
    browserResult
  );

  const result: BotDetectionResult = {
    combined,
    layers: {
      tls: tlsScoring
        ? {
            classification: tlsScoring.classification,
            confidence: tlsScoring.confidence,
            matchedClient: tlsScoring.matchedClient,
            ja3: fingerprintResult?.ja3.hash ?? null,
            ja4,
          }
        : null,
      headers: headerResult,
      behavior: behaviorResult,
      browser: browserResult,
    },
    meta: {
      ip,
      ja4,
      processedAt: startedAt,
      layer3Available: browserResult !== null,
    },
  };

  // Log (fire-and-forget)
  logRequestObservation(req, ip, ja4, headerResult, behaviorResult, combined);

  return result;
}

// ─── Architecture A: single-port ─────────────────────────────────────────────

export const detectionMiddleware: RequestHandler = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    req.botDetection = await runDetection(req, null);
  } catch (err) {
    console.error("[Detection] error (non-fatal):", err);
  }
  next();
};

// ─── Internal instrumentation paths ──────────────────────────────────────────
// The bot-detector's OWN API routes (called server-to-server by EverShop's
// proxies) must NOT be scored or fed into the per-IP behavior session. They
// carry no real User-Agent and fire in parallel bursts, which would otherwise
// poison the behavior session (artificially tiny request gaps, "UA rotation").
// The actual scoring for EverShop traffic happens inside the POST /api/detect
// handler via detectFromPayload — not in this middleware.
const INTERNAL_PATH_PREFIXES = ["/api/"];

function isInternalPath(path: string): boolean {
  return INTERNAL_PATH_PREFIXES.some((p) => path.startsWith(p));
}

// ─── Architecture B: two-port factory ────────────────────────────────────────

export function makeDetectionMiddleware(
  fingerprintByIP: Map<string, FingerprintResult>
): RequestHandler {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      // Skip our own instrumentation endpoints so they don't pollute sessions
      if (isInternalPath(req.path)) {
        return next();
      }
      const ip =
        (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
        req.socket?.remoteAddress ||
        "unknown";
      const preloaded = fingerprintByIP.get(ip) ?? null;
      req.botDetection = await runDetection(req, preloaded);
    } catch (err) {
      console.error("[Detection] error (non-fatal):", err);
    }
    next();
  };
}

// ─── Logger ───────────────────────────────────────────────────────────────────

function logRequestObservation(
  req: Request,
  ip: string,
  ja4: string | null,
  headerResult: HeaderAnalysisResult,
  behaviorResult: BehaviorAnalysisResult,
  combined: CombinedScore
): void {
  if (!isDBConnected()) return;
  new RequestObservation({
    timestamp: new Date(),
    ip,
    method: req.method,
    path: req.path,
    queryKeys: Object.keys(req.query ?? {}),
    userAgent: req.headers["user-agent"] ?? null,
    referer: req.headers["referer"] ?? null,
    secFetchSite: req.headers["sec-fetch-site"] ?? null,
    secFetchMode: req.headers["sec-fetch-mode"] ?? null,
    hadSecChua: !!req.headers["sec-ch-ua"],
    headerClassification: headerResult.classification,
    headerConfidence: headerResult.confidence,
    headerBotScore: headerResult.botScore,
    behaviorClassification: behaviorResult.classification,
    behaviorConfidence: behaviorResult.confidence,
    combinedClassification: combined.classification,
    combinedConfidence: combined.confidence,
    gapFromPreviousMs: null,
    ja4,
  })
    .save()
    .catch((err: Error) => {
      console.error("[Detection] Log failed (non-fatal):", err.message);
    });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function getBotDetection(req: Request): BotDetectionResult | undefined {
  return req.botDetection;
}

export function isLikelyBot(req: Request, confidenceThreshold = 0.85): boolean {
  const d = req.botDetection;
  if (!d) return false;
  return (
    d.combined.classification === "bot" &&
    d.combined.confidence >= confidenceThreshold
  );
}

// ─── Programmatic API (called by /api/detect endpoint) ───────────────────────

export interface DetectPayloadResult {
  /** 0 = human/unknown, 1 = bot */
  isBot: 0 | 1;
  confidence: number;
  classification: "human" | "bot" | "unknown";
  matchedClient: string | null;
  layers: {
    headers: { classification: string; confidence: number; botScore: number };
    behavior: { classification: string; confidence: number; botScore: number };
    browser: { classification: string; confidence: number; botScore: number } | null;
  };
}

/**
 * detectFromPayload — Layer 2a + 2b + 3 pipeline without an Express req object.
 *
 * Used by POST /api/detect so that EverShop (or any HTTP proxy) can ask the
 * bot-detector to score an incoming request by forwarding its IP and headers.
 * Layer 1 (TLS/JA3) is intentionally omitted here because EverShop traffic
 * arrives as plain HTTP — the TLS ClientHello never reaches Node.
 *
 * @param ip       - Client IP address
 * @param headers  - Raw HTTP headers from the incoming request
 * @param cookies  - Parsed cookie map (key → value)
 * @param method   - HTTP method (GET, POST, …)
 * @param path     - URL path (e.g. /products)
 * @param botScoreThreshold - Minimum combined bot score to flip isBot to 1 (default 0.65)
 */
export async function detectFromPayload(
  ip: string,
  headers: Record<string, string | string[] | undefined>,
  cookies: Record<string, string> = {},
  method = "GET",
  path = "/",
  botScoreThreshold = 0.65
): Promise<DetectPayloadResult> {
  // ── Layer 2a: HTTP header consistency (sync, <0.1ms) ─────────────────────
  const headerResult: HeaderAnalysisResult = analyzeHeaders(
    headers as any,
    method,
    path
  );

  // ── Layer 2b: Behavioral analysis (async, reads Redis-like in-memory store)
  const behaviorResult: BehaviorAnalysisResult = await analyzeBehavior(
    ip,
    path,
    (headers["user-agent"] as string) ?? null,
    (headers["referer"] as string) ?? null,
    (headers["sec-fetch-site"] as string) ?? null
  );

  // ── Layer 3: Browser fingerprint (async, MongoDB cookie lookup) ───────────
  let browserResult: BrowserAnalysisResult | null = null;
  const fpSessionToken = cookies["fp_session"] ?? null;
  if (fpSessionToken && isDBConnected()) {
    try {
      const { BrowserFingerprintSession } = await import(
        "../db/schemasLayer3"
      );
      const session = await BrowserFingerprintSession.findOne(
        { sessionToken: fpSessionToken },
        {
          classification: 1,
          confidence: 1,
          botScore: 1,
          botSignals: 1,
          humanSignals: 1,
        },
        { lean: true }
      );
      if (session) {
        browserResult = {
          classification: session.classification,
          confidence: session.confidence,
          botScore: session.botScore,
          definitive: (session.botSignals ?? []).some((s: string) =>
            ["webdriver_true", "webgl_headless_renderer", "bot_globals_present"].includes(s)
          ),
          definitiveReason: null,
          behavioralScored: false,
          signals: [
            ...(session.botSignals ?? []).map((name: string) => ({ name, weight: -0.5, detail: name })),
            ...(session.humanSignals ?? []).map((name: string) => ({ name, weight: 0.3, detail: name })),
          ],
        };
      }
    } catch {
      // Layer 3 unavailable — proceed without it
    }
  }

  // ── Combine ───────────────────────────────────────────────────────────────
  const combined: CombinedScore = combineScores(
    null, // Layer 1 TLS not available for plain-HTTP EverShop traffic
    headerResult,
    behaviorResult,
    browserResult
  );

  // Log observation (fire-and-forget, same as the Express middleware)
  if (isDBConnected()) {
    new RequestObservation({
      timestamp: new Date(),
      ip,
      method,
      path,
      queryKeys: [],
      userAgent: (headers["user-agent"] as string) ?? null,
      referer: (headers["referer"] as string) ?? null,
      secFetchSite: (headers["sec-fetch-site"] as string) ?? null,
      secFetchMode: (headers["sec-fetch-mode"] as string) ?? null,
      hadSecChua: !!(headers["sec-ch-ua"]),
      headerClassification: headerResult.classification,
      headerConfidence: headerResult.confidence,
      headerBotScore: headerResult.botScore,
      behaviorClassification: behaviorResult.classification,
      behaviorConfidence: behaviorResult.confidence,
      combinedClassification: combined.classification,
      combinedConfidence: combined.confidence,
      gapFromPreviousMs: null,
      ja4: null,
    })
      .save()
      .catch(() => {});
  }

  const isBotFlag: 0 | 1 =
    combined.classification === "bot" && combined.combinedBotScore >= botScoreThreshold ? 1 : 0;

  return {
    isBot: isBotFlag,
    confidence: combined.confidence,
    classification: combined.classification as "human" | "bot" | "unknown",
    matchedClient: null,
    layers: {
      headers: {
        classification: headerResult.classification,
        confidence: headerResult.confidence,
        botScore: headerResult.botScore,
      },
      behavior: {
        classification: behaviorResult.classification,
        confidence: behaviorResult.confidence,
        botScore: behaviorResult.botScore,
      },
      browser: browserResult
        ? {
            classification: browserResult.classification,
            confidence: browserResult.confidence,
            botScore: browserResult.botScore,
          }
        : null,
    },
  };
}
