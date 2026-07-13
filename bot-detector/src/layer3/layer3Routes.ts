/**
 * Layer 3 Routes
 *
 * GET  /api/fp-collect.js  — serves the JS collector snippet
 * POST /api/fp-submit      — Phase 1: receives static environment fingerprint,
 *                            creates session, sets fp_session cookie
 * POST /api/fp-behavior    — Phase 2: receives behavioral signals (5s after load),
 *                            updates session, recalculates combined score
 */

import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { Router, Request, Response } from "express";

import { isDBConnected } from "../db/connection";
import { BrowserFingerprintSession } from "../db/schemasLayer3";
import { IBehavioralSignals } from "../db/schemasLayer3";
import {
  analyzeBrowserFingerprint,
  analyzeBehavioralSignals,
  combinePhaseScores,
  BrowserFingerprintPayload,
} from "./browserAnalyzer";

export const layer3Router = Router();

// ── Collector script cache ────────────────────────────────────────────────────
let _collectorScript: string | null = null;

function getCollectorScript(): string {
  if (_collectorScript) return _collectorScript;
  try {
    _collectorScript = fs.readFileSync(
      path.join(__dirname, "fpCollector.js"),
      "utf8"
    );
  } catch {
    _collectorScript = "/* fp-collect.js not found */";
  }
  return _collectorScript;
}

// ── GET /api/fp-collect.js ────────────────────────────────────────────────────

layer3Router.get("/fp-collect.js", (_req: Request, res: Response): void => {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(getCollectorScript());
});

// ── POST /api/fp-submit (Phase 1) ─────────────────────────────────────────────

layer3Router.post(
  "/fp-submit",
  async (req: Request, res: Response): Promise<void> => {
    try {
      const payload = req.body as BrowserFingerprintPayload;
      if (!payload || typeof payload !== "object") {
        res.status(400).end();
        return;
      }

      const ip =
        (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
        req.socket?.remoteAddress ||
        "unknown";
      const httpUserAgent = req.headers["user-agent"] ?? null;

      const analysis = analyzeBrowserFingerprint(payload, httpUserAgent);
      const sessionToken = crypto.randomBytes(32).toString("hex");

      // Set cookie before responding
      res.cookie("fp_session", sessionToken, {
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        maxAge: 4 * 60 * 60 * 1000,
      });
      res.status(204).end();

      // Persist (fire-and-forget)
      if (isDBConnected()) {
        new BrowserFingerprintSession({
          sessionToken,
          ip,
          createdAt: new Date(),
          behavioralReceived: false,

          canvasHash: payload.canvasHash ?? null,
          webglRenderer: payload.webglRenderer ?? null,
          webglVendor: payload.webglVendor ?? null,
          webglHash: payload.webglHash ?? null,
          jsUserAgent: payload.jsUserAgent ?? null,
          platform: payload.platform ?? null,
          language: payload.language ?? null,
          languages: payload.languages ?? [],
          hardwareConcurrency: payload.hardwareConcurrency ?? null,
          deviceMemory: payload.deviceMemory ?? null,
          screenResolution: payload.screenResolution ?? null,
          devicePixelRatio: payload.devicePixelRatio ?? null,
          maxTouchPoints: payload.maxTouchPoints ?? null,
          timezone: payload.timezone ?? null,
          fontsDetected: payload.fontsDetected ?? [],
          pluginCount: payload.pluginCount ?? null,
          audioHash: payload.audioHash ?? null,
          webdriverPresent: payload.webdriverPresent ?? false,
          chromePresentInWindow: payload.chromePresentInWindow ?? false,
          notificationsPermission: payload.notificationsPermission ?? null,
          timingPrecision: payload.timingPrecision ?? null,
          botGlobalsDetected: payload.botGlobalsDetected ?? [],
          behavioralSignals: null,

          classification: analysis.classification,
          confidence: analysis.confidence,
          botScore: analysis.botScore,
          botSignals: analysis.signals
            .filter((s) => s.weight < 0)
            .map((s) => s.name),
          humanSignals: analysis.signals
            .filter((s) => s.weight > 0)
            .map((s) => s.name),
        })
          .save()
          .catch((err: Error) => {
            console.error("[Layer3] Phase 1 save failed:", err.message);
          });

        console.log(
          `[Layer3] Phase 1: ${ip} → ${analysis.classification}(${(
            analysis.confidence * 100
          ).toFixed(0)}%)` +
            (analysis.definitive ? ` ⚠ ${analysis.definitiveReason}` : "")
        );
      }
    } catch (err) {
      console.error("[Layer3] fp-submit error:", err);
      if (!res.headersSent) res.status(204).end();
    }
  }
);

// ── POST /api/fp-behavior (Phase 2) ──────────────────────────────────────────

layer3Router.post(
  "/fp-behavior",
  async (req: Request, res: Response): Promise<void> => {
    // Always respond immediately
    res.status(204).end();

    try {
      const body = req.body as { behavioralSignals: IBehavioralSignals };
      if (!body?.behavioralSignals) return;

      const behavioral = body.behavioralSignals;

      // Read the session token from the cookie set in Phase 1
      let token: string | undefined;
      if ((req as any).cookies?.fp_session) {
        token = (req as any).cookies.fp_session;
      } else {
        const cookieHeader = req.headers.cookie ?? "";
        const match = cookieHeader.match(/(?:^|;\s*)fp_session=([^;]+)/);
        token = match?.[1];
      }

      if (!token) {
        console.warn("[Layer3] Phase 2 received but no fp_session cookie");
        return;
      }

      if (!isDBConnected()) return;

      // Load the existing session created by Phase 1
      const session = await BrowserFingerprintSession.findOne({
        sessionToken: token,
      });
      if (!session) {
        console.warn(
          "[Layer3] Phase 2 session not found for token:",
          token.slice(0, 8)
        );
        return;
      }

      // Score Phase 2 behavioral signals
      const phase2 = analyzeBehavioralSignals(behavioral);

      // Reconstruct Phase 1 result from stored signals
      const phase1: import("./browserAnalyzer").BrowserAnalysisResult = {
        classification: session.classification,
        confidence: session.confidence,
        botScore: session.botScore,
        signals: session.botSignals.map((n) => ({
          name: n,
          weight: -0.5,
          detail: n,
        })),
        definitive: session.botSignals.some((s) =>
          [
            "webdriver_true",
            "webgl_headless_renderer",
            "bot_globals_present",
          ].includes(s)
        ),
        definitiveReason: null,
        behavioralScored: false,
      };

      // Combine both phases
      const combined = combinePhaseScores(phase1, phase2);

      // Update session with behavioral data + new classification
      session.behavioralSignals = behavioral;
      session.behavioralReceived = true;
      session.classification = combined.classification;
      session.confidence = combined.confidence;
      session.botScore = combined.botScore;
      session.botSignals = combined.signals
        .filter((s) => s.weight < 0)
        .map((s) => s.name);
      session.humanSignals = combined.signals
        .filter((s) => s.weight > 0)
        .map((s) => s.name);

      await session.save();

      console.log(
        `[Layer3] Phase 2: ${session.ip} → ${combined.classification}(${(
          combined.confidence * 100
        ).toFixed(0)}%)` +
          (combined.definitive ? ` ⚠ ${combined.definitiveReason}` : "") +
          ` [interaction=${behavioral.hadAnyInteraction}, mouse=${behavioral.mouseMoveCount}, clicks=${behavioral.clickCount}]`
      );
    } catch (err) {
      console.error("[Layer3] fp-behavior error:", err);
    }
  }
);
