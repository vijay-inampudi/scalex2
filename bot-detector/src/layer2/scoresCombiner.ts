/**
 * Score Combiner — All Layers
 *
 * Combines Layer 1 (TLS), Layer 2a (headers), Layer 2b (behavior),
 * and Layer 3 (browser environment) into a single verdict.
 *
 * ─── Weights ─────────────────────────────────────────────────────────────────
 *
 * Without Layer 3 (JS not yet run / cookie not present):
 *   TLS:      0.25
 *   Headers:  0.35
 *   Behavior: 0.40
 *
 * With Layer 3:
 *   TLS:      0.15   (reduced — Layer 3 is more reliable)
 *   Headers:  0.20
 *   Behavior: 0.30
 *   Browser:  0.35   (highest — canvas/WebGL/webdriver are very hard to fake)
 *
 * ─── Override rules (short-circuit) ──────────────────────────────────────────
 *
 *  1. Honeypot hit                     → bot, 0.99
 *  2. Machine speed (< 50ms gap)       → bot, 0.96
 *  3. Layer 3 DEFINITIVE signal        → bot, 0.97+
 *     (webdriver=true, headless WebGL, bot globals)
 *  4. All available layers agree bot   → bot, 0.97
 *  5. Headless triple-signal in headers → trust headers more
 *
 * ─── "unknown" policy ────────────────────────────────────────────────────────
 * combinedBotScore 0.31–0.64 → always 'unknown', never guess.
 * Never auto-block 'unknown'.
 */

import { Classification } from "../db/schemas";
import { HeaderAnalysisResult } from "./headerAnalyzer";
import { BehaviorAnalysisResult } from "./behaviorAnalyzer";
import { ScoringResult } from "../db/scoringService";
import { BrowserAnalysisResult } from "../layer3/browserAnalyzer";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LayerScore {
  classification: Classification;
  confidence: number;
  botScore: number;
}

export interface CombinedScore {
  classification: Classification;
  confidence: number;
  combinedBotScore: number;
  overrideApplied: boolean;
  overrideReason: string | null;
  layers: {
    tls: LayerScore | null;
    headers: LayerScore;
    behavior: LayerScore;
    browser: LayerScore | null; // null when Layer 3 not yet collected
  };
  verdict: string;
}

// ─── Weights ──────────────────────────────────────────────────────────────────

const WEIGHTS_WITHOUT_L3 = {
  tls: 0.25,
  headers: 0.35,
  behavior: 0.4,
  browser: 0.0,
};
const WEIGHTS_WITH_L3 = {
  tls: 0.15,
  headers: 0.2,
  behavior: 0.3,
  browser: 0.35,
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function toBotScore(cls: Classification, conf: number): number {
  switch (cls) {
    case "bot":
      return conf;
    case "human":
      return 1 - conf;
    case "unknown":
      return 0.5;
  }
}

// ─── Main Combiner ────────────────────────────────────────────────────────────

export function combineScores(
  tlsScoring: ScoringResult | null,
  headerResult: HeaderAnalysisResult,
  behaviorResult: BehaviorAnalysisResult,
  browserResult: BrowserAnalysisResult | null = null
): CombinedScore {
  // ── Layer scores ──────────────────────────────────────────────────────────

  const tlsLayer: LayerScore | null = tlsScoring
    ? {
        classification: tlsScoring.classification,
        confidence: tlsScoring.confidence,
        botScore: toBotScore(tlsScoring.classification, tlsScoring.confidence),
      }
    : null;

  const headerLayer: LayerScore = {
    classification: headerResult.classification,
    confidence: headerResult.confidence,
    botScore: headerResult.botScore,
  };

  const behaviorLayer: LayerScore = {
    classification: behaviorResult.classification,
    confidence: behaviorResult.confidence,
    botScore: behaviorResult.botScore,
  };

  const browserLayer: LayerScore | null = browserResult
    ? {
        classification: browserResult.classification,
        confidence: browserResult.confidence,
        botScore: browserResult.botScore,
      }
    : null;

  // ── Override 1: Honeypot hit ──────────────────────────────────────────────
  if (behaviorResult.sessionStats.hitHoneypot) {
    return build(
      0.99,
      tlsLayer,
      headerLayer,
      behaviorLayer,
      browserLayer,
      true,
      "honeypot_hit",
      "Definitive bot — hit honeypot trap"
    );
  }

  // ── Override 2: Machine-speed requests ───────────────────────────────────
  // Require SUSTAINED machine speed (2+ sub-50ms gaps in the last minute), not a
  // single fast gap — real browsers fire sub-resource/XHR requests in parallel
  // bursts that are naturally <50ms apart, which must not be treated as a bot.
  const { minRequestGapMs, machineSpeedSustained } =
    behaviorResult.sessionStats;
  if (
    machineSpeedSustained &&
    minRequestGapMs < 50 &&
    minRequestGapMs !== Infinity
  ) {
    return build(
      0.96,
      tlsLayer,
      headerLayer,
      behaviorLayer,
      browserLayer,
      true,
      "machine_speed_requests",
      `Sustained machine-speed requests: ${minRequestGapMs}ms minimum gap`
    );
  }

  // ── Override 3: Layer 3 DEFINITIVE signal ────────────────────────────────
  if (browserResult?.definitive) {
    const conf = Math.min(0.99, 0.93 + browserResult.botScore * 0.06);
    return build(
      conf,
      tlsLayer,
      headerLayer,
      behaviorLayer,
      browserLayer,
      true,
      `browser_definitive:${browserResult.definitiveReason}`,
      `Browser environment definitive bot signal: ${browserResult.definitiveReason}`
    );
  }

  // ── Override 4: All available layers agree bot ────────────────────────────
  const layerClassifications = [
    tlsLayer?.classification,
    headerLayer.classification,
    behaviorLayer.classification,
    browserLayer?.classification,
  ].filter(Boolean);

  const allAgreeBot =
    layerClassifications.length >= 2 &&
    layerClassifications.every((c) => c === "bot");

  if (allAgreeBot) {
    // Only average the layers that are actually present (non-null)
    const presentConfidences = [
      tlsLayer?.confidence,
      headerLayer.confidence,
      behaviorLayer.confidence,
      browserLayer?.confidence,
    ].filter((c): c is number => c !== undefined && c !== null);
    const avg =
      presentConfidences.reduce((a, b) => a + b, 0) / presentConfidences.length;
    return build(
      Math.min(0.97, avg + 0.05),
      tlsLayer,
      headerLayer,
      behaviorLayer,
      browserLayer,
      true,
      "all_layers_agree_bot",
      "All available layers independently classified as bot"
    );
  }

  // ── Override 5: Headless triple-signal ───────────────────────────────────
  const strongHeadless =
    headerResult.flags.secChuaMismatch &&
    headerResult.flags.missingSecFetch &&
    headerResult.flags.missingAcceptLanguage;

  // ── Weighted combination ──────────────────────────────────────────────────

  const W = browserLayer ? WEIGHTS_WITH_L3 : WEIGHTS_WITHOUT_L3;

  // When headless triple-signal, shift weight heavily to headers
  const effectiveW = strongHeadless
    ? {
        ...W,
        headers: W.headers + 0.15,
        tls: Math.max(0, W.tls - 0.1),
        behavior: Math.max(0, W.behavior - 0.05),
      }
    : W;

  let weightedScore = 0;
  let totalW = 0;

  if (tlsLayer) {
    weightedScore += tlsLayer.botScore * effectiveW.tls;
    totalW += effectiveW.tls;
  }
  weightedScore += headerLayer.botScore * effectiveW.headers;
  totalW += effectiveW.headers;
  weightedScore += behaviorLayer.botScore * effectiveW.behavior;
  totalW += effectiveW.behavior;
  if (browserLayer) {
    weightedScore += browserLayer.botScore * effectiveW.browser;
    totalW += effectiveW.browser;
  }

  const combinedBotScore = totalW > 0 ? weightedScore / totalW : 0.5;

  return build(
    combinedBotScore,
    tlsLayer,
    headerLayer,
    behaviorLayer,
    browserLayer,
    strongHeadless,
    strongHeadless ? "headless_browser_signals" : null,
    null
  );
}

// ─── Result builder ───────────────────────────────────────────────────────────

function build(
  combinedBotScore: number,
  tls: LayerScore | null,
  headers: LayerScore,
  behavior: LayerScore,
  browser: LayerScore | null,
  overrideApplied: boolean,
  overrideReason: string | null,
  verdictOverride: string | null
): CombinedScore {
  let classification: Classification;
  let confidence: number;

  if (combinedBotScore >= 0.65) {
    classification = "bot";
    confidence = Math.min(0.99, combinedBotScore);
  } else if (combinedBotScore <= 0.3) {
    classification = "human";
    confidence = Math.min(0.99, 1 - combinedBotScore);
  } else {
    classification = "unknown";
    confidence = 1 - Math.abs(combinedBotScore - 0.5) * 2;
  }

  const verdict =
    verdictOverride ??
    [
      `combined=${classification}(${(confidence * 100).toFixed(0)}%)`,
      `score=${combinedBotScore.toFixed(2)}`,
      tls ? `tls=${tls.classification}` : "tls=n/a",
      `headers=${headers.classification}(${(headers.confidence * 100).toFixed(
        0
      )}%)`,
      `behavior=${behavior.classification}(${(
        behavior.confidence * 100
      ).toFixed(0)}%)`,
      browser
        ? `browser=${browser.classification}(${(
            browser.confidence * 100
          ).toFixed(0)}%)`
        : "browser=pending",
    ].join(" | ");

  return {
    classification,
    confidence,
    combinedBotScore,
    overrideApplied,
    overrideReason,
    layers: { tls, headers, behavior, browser },
    verdict,
  };
}
