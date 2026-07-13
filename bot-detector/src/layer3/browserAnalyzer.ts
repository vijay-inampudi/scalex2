/**
 * Browser Environment + Behavioral Analyzer — Layer 3
 *
 * Two scoring functions:
 *
 *  analyzeBrowserFingerprint()  — scores Phase 1 static environment signals
 *                                 (canvas, WebGL, navigator APIs, bot globals)
 *                                 Called immediately when Phase 1 data arrives.
 *
 *  analyzeBehavioralSignals()   — scores Phase 2 behavioral signals
 *                                 (mouse, scroll, click anatomy, keyboard timing)
 *                                 Called 5 seconds later when Phase 2 data arrives.
 *
 *  combinePhaseScores()         — merges both scores into a final verdict.
 *                                 Phase 2 behavioral signals are weighted higher
 *                                 because they are the hardest to fake.
 *
 * ─── Why behavioral signals are the best frontend bot detector ───────────────
 *
 * A stealth Playwright bot (puppeteer-extra-plugin-stealth) can:
 *   ✓ patch navigator.webdriver = false
 *   ✓ spoof window.chrome
 *   ✓ fake plugins count
 *   ✓ use a real GPU machine for canvas/WebGL
 *
 * But it CANNOT easily fake:
 *   ✗ Natural mouse movement curves (real curves need human motor control)
 *   ✗ Realistic click hold duration (80-250ms, not <5ms)
 *   ✗ Variable keyboard timing (natural rhythm vs uniform delays)
 *   ✗ Having ANY interaction in 5 seconds (bots often act without interacting)
 *   ✗ Scroll behavior (humans scroll to see content; bots often don't)
 *
 * The most powerful single signal: hadAnyInteraction = false after 5 seconds
 * on a product page. Humans ALWAYS scroll, move the mouse, or click within 5s.
 * Bots that are just scraping content or checking prices often don't interact at all.
 */

import { Classification } from "../db/schemas";
import { IBehavioralSignals } from "../db/schemasLayer3";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BrowserFingerprintPayload {
  canvasHash: string | null;
  webglRenderer: string | null;
  webglVendor: string | null;
  webglHash: string | null;
  jsUserAgent: string | null;
  platform: string | null;
  language: string | null;
  languages: string[];
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  screenResolution: string | null;
  devicePixelRatio: number | null;
  maxTouchPoints: number | null;
  timezone: string | null;
  fontsDetected: string[];
  pluginCount: number | null;
  audioHash: string | null;
  webdriverPresent: boolean;
  chromePresentInWindow: boolean;
  notificationsPermission: string | null;
  timingPrecision: number | null;
  botGlobalsDetected: string[];
  behavioralSignals: IBehavioralSignals | null;
}

export interface BrowserSignal {
  name: string;
  weight: number;
  detail: string;
}

export interface BrowserAnalysisResult {
  classification: Classification;
  confidence: number;
  botScore: number;
  signals: BrowserSignal[];
  definitive: boolean;
  definitiveReason: string | null;
  /** true once Phase 2 behavioral data has been incorporated */
  behavioralScored: boolean;
}

// ─── Known headless WebGL renderers ──────────────────────────────────────────

const HEADLESS_WEBGL_RENDERERS = [
  "swiftshader",
  "llvmpipe",
  "softpipe",
  "swr",
  "mesa offscreen",
  "virtualbox",
  "vmware",
  "parallels",
  "microsoft basic render driver",
  "google swiftshader",
];

// ─── Phase 1: Static environment scoring ─────────────────────────────────────

export function analyzeBrowserFingerprint(
  payload: BrowserFingerprintPayload,
  httpUserAgent: string | null
): BrowserAnalysisResult {
  const signals: BrowserSignal[] = [];
  let definitive = false;
  let definitiveReason: string | null = null;

  // 1. navigator.webdriver
  if (payload.webdriverPresent) {
    signals.push({
      name: "webdriver_true",
      weight: -1.0,
      detail: "navigator.webdriver = true — Puppeteer/Playwright/Selenium",
    });
    definitive = true;
    definitiveReason = "webdriver_flag_set";
  } else {
    signals.push({
      name: "webdriver_false",
      weight: 0.15,
      detail: "navigator.webdriver = false",
    });
  }

  // 2. Bot automation globals
  if (payload.botGlobalsDetected.length > 0) {
    signals.push({
      name: "bot_globals_present",
      weight: -0.9,
      detail: `Automation globals: ${payload.botGlobalsDetected.join(", ")}`,
    });
    definitive = true;
    definitiveReason = definitiveReason ?? "bot_globals_detected";
  }

  // 3. WebGL renderer
  if (!payload.webglRenderer && !payload.webglVendor) {
    signals.push({
      name: "webgl_unavailable",
      weight: -0.65,
      detail: "WebGL not available — headless or WebGL disabled",
    });
  } else {
    const rl = (payload.webglRenderer ?? "").toLowerCase();
    if (HEADLESS_WEBGL_RENDERERS.some((r) => rl.includes(r))) {
      signals.push({
        name: "webgl_headless_renderer",
        weight: -0.95,
        detail: `Headless/server WebGL renderer: "${payload.webglRenderer}"`,
      });
      definitive = true;
      definitiveReason = definitiveReason ?? "headless_webgl_renderer";
    } else if (rl.length > 10) {
      signals.push({
        name: "webgl_real_gpu",
        weight: 0.4,
        detail: `Real GPU: "${payload.webglRenderer?.slice(0, 60)}"`,
      });
    }
  }

  // 4. Canvas
  if (!payload.canvasHash) {
    signals.push({
      name: "canvas_empty",
      weight: -0.7,
      detail: "Canvas API returned no data",
    });
  } else if (payload.canvasHash === "data:,") {
    signals.push({
      name: "canvas_blank",
      weight: -0.85,
      detail: "Canvas rendered blank — headless Chrome without GPU",
    });
  } else {
    signals.push({
      name: "canvas_has_data",
      weight: 0.25,
      detail: `Canvas fingerprint present (${payload.canvasHash.length} chars)`,
    });
  }

  // 5. window.chrome
  const claimsToBeChrome =
    (httpUserAgent ?? "").includes("Chrome/") ||
    (payload.jsUserAgent ?? "").includes("Chrome/");
  if (claimsToBeChrome) {
    if (!payload.chromePresentInWindow) {
      signals.push({
        name: "chrome_missing_from_window",
        weight: -0.75,
        detail: "Claims Chrome UA but window.chrome absent — headless default",
      });
    } else {
      signals.push({
        name: "chrome_in_window",
        weight: 0.25,
        detail: "window.chrome present — consistent with real Chrome",
      });
    }
  }

  // 6. Plugins
  const isMobile =
    (payload.maxTouchPoints ?? 0) > 1 ||
    (payload.platform ?? "").toLowerCase().includes("arm");
  if (!isMobile && payload.pluginCount !== null) {
    if (payload.pluginCount === 0 && claimsToBeChrome) {
      signals.push({
        name: "zero_plugins_desktop_chrome",
        weight: -0.8,
        detail:
          "Desktop Chrome with 0 plugins — headless default (real Chrome has 3+)",
      });
    } else if (payload.pluginCount > 0) {
      signals.push({
        name: "plugins_present",
        weight: 0.3,
        detail: `${payload.pluginCount} plugins present`,
      });
    }
  }

  // 7. UA consistency
  if (payload.jsUserAgent && httpUserAgent) {
    const jsCore = payload.jsUserAgent.split(" ").slice(0, 3).join(" ");
    const httpCore = httpUserAgent.split(" ").slice(0, 3).join(" ");
    if (jsCore === httpCore) {
      signals.push({
        name: "ua_js_http_consistent",
        weight: 0.25,
        detail: "JS navigator.userAgent matches HTTP User-Agent",
      });
    } else {
      signals.push({
        name: "ua_js_http_mismatch",
        weight: -0.8,
        detail: `UA mismatch: JS="${payload.jsUserAgent.slice(
          0,
          50
        )}" HTTP="${httpUserAgent.slice(0, 50)}"`,
      });
    }
  }

  // 8. Audio
  if (!payload.audioHash) {
    signals.push({
      name: "audio_suspended",
      weight: 0.0,
      detail: "AudioContext suspended (no user gesture) — neutral",
    });
  } else if (payload.audioHash === "silent" || payload.audioHash === "0") {
    signals.push({
      name: "audio_silent",
      weight: -0.6,
      detail: "AudioContext silent — headless without audio device",
    });
  } else {
    signals.push({
      name: "audio_has_data",
      weight: 0.2,
      detail: "AudioContext produced data — real hardware",
    });
  }

  // 9. Fonts
  const fontCount = payload.fontsDetected.length;
  if (fontCount === 0) {
    signals.push({
      name: "no_fonts_detected",
      weight: -0.5,
      detail: "No system fonts — minimal headless environment",
    });
  } else if (fontCount >= 5) {
    signals.push({
      name: "fonts_detected",
      weight: 0.2,
      detail: `${fontCount} system fonts — real OS install`,
    });
  }

  // 10. Hardware
  if (
    payload.hardwareConcurrency === null ||
    payload.hardwareConcurrency === undefined
  ) {
    signals.push({
      name: "hardware_concurrency_missing",
      weight: -0.35,
      detail: "navigator.hardwareConcurrency unavailable",
    });
  } else if (
    payload.hardwareConcurrency >= 2 &&
    payload.hardwareConcurrency <= 32
  ) {
    signals.push({
      name: "hardware_concurrency_normal",
      weight: 0.15,
      detail: `hardwareConcurrency = ${payload.hardwareConcurrency}`,
    });
  } else if (payload.hardwareConcurrency > 64) {
    signals.push({
      name: "hardware_concurrency_server",
      weight: -0.4,
      detail: `hardwareConcurrency = ${payload.hardwareConcurrency} — server hardware`,
    });
  }

  // 11. Screen
  if (!payload.screenResolution) {
    signals.push({
      name: "screen_resolution_missing",
      weight: -0.25,
      detail: "No screen resolution",
    });
  } else {
    const [w, h] = payload.screenResolution.split("x").map(Number);
    if (w && h) {
      if ((w === 800 && h === 600) || (w === 1024 && h === 768)) {
        signals.push({
          name: "screen_bot_default_resolution",
          weight: -0.3,
          detail: `${payload.screenResolution} — common headless default`,
        });
      } else if (w >= 1280 && h >= 720) {
        signals.push({
          name: "screen_reasonable_resolution",
          weight: 0.1,
          detail: `${payload.screenResolution} — normal display`,
        });
      }
    }
  }

  // 12. Timing precision
  if (payload.timingPrecision !== null) {
    if (payload.timingPrecision < 0.01) {
      signals.push({
        name: "timing_full_precision",
        weight: -0.25,
        detail: `performance.now() precision ${payload.timingPrecision}ms — no jitter`,
      });
    } else if (payload.timingPrecision >= 0.1) {
      signals.push({
        name: "timing_has_jitter",
        weight: 0.15,
        detail: `performance.now() precision ${payload.timingPrecision}ms — jitter present`,
      });
    }
  }

  // 13. Language consistency
  if (payload.languages.length === 0 && payload.language) {
    signals.push({
      name: "languages_array_empty",
      weight: -0.3,
      detail: "navigator.languages empty but language is set",
    });
  } else if (
    payload.languages.length > 0 &&
    payload.language &&
    payload.languages[0] === payload.language
  ) {
    signals.push({
      name: "language_consistent",
      weight: 0.1,
      detail: "navigator.languages[0] matches navigator.language",
    });
  }

  return scoreSignals(signals, definitive, definitiveReason, false);
}

// ─── Phase 2: Behavioral scoring ─────────────────────────────────────────────

/**
 * Scores behavioral signals collected over the 5-second observation window.
 * Returns a standalone BrowserAnalysisResult for the behavioral dimension.
 * Call combinePhaseScores() to merge with Phase 1.
 */
export function analyzeBehavioralSignals(
  b: IBehavioralSignals
): BrowserAnalysisResult {
  const signals: BrowserSignal[] = [];
  let definitive = false;
  let definitiveReason: string | null = null;

  // ── 1. Interaction presence — strongest single signal ─────────────────────
  // A real user on a product page will ALWAYS do something in 5 seconds:
  // move the mouse, scroll, glance at images, maybe click.
  // A bot that is only extracting page content has zero reason to interact.
  if (!b.hadAnyInteraction) {
    signals.push({
      name: "no_interaction_in_5s",
      weight: -0.9,
      detail:
        "Zero mouse/scroll/click/key events in 5 seconds — page visitor never interacted",
    });
    definitive = true;
    definitiveReason = "no_interaction_detected";
  } else {
    const t = b.firstInteractionMs ?? 0;
    if (t < 50) {
      // Interacted before the page even finished rendering — bot acting on a timer
      signals.push({
        name: "interaction_before_render",
        weight: -0.75,
        detail: `First interaction at ${t}ms after load — before page rendered`,
      });
    } else if (t < 300) {
      signals.push({
        name: "interaction_very_fast",
        weight: -0.4,
        detail: `First interaction at ${t}ms — unusually fast for human reading`,
      });
    } else if (t >= 300 && t <= 8000) {
      signals.push({
        name: "interaction_natural_timing",
        weight: 0.35,
        detail: `First interaction at ${t}ms — natural human reading+reaction time`,
      });
    }
  }

  // ── 2. Mouse movement ─────────────────────────────────────────────────────
  if (b.mouseMoveCount === 0) {
    signals.push({
      name: "no_mouse_movement",
      weight: -0.55,
      detail: "No mouse movement detected — automated browser or mobile bot",
    });
  } else {
    // Curvature: humans produce natural curves, bots produce straight lines
    // After 5 seconds of human movement, curveCScore is typically > 1.0
    if (b.mouseCurveScore < 0.05 && b.mouseMoveCount > 5) {
      signals.push({
        name: "mouse_perfectly_straight",
        weight: -0.7,
        detail: `Mouse moved ${b.mouseMoveCount} times but curvature = ${b.mouseCurveScore} — bot moving in straight lines`,
      });
    } else if (b.mouseCurveScore > 0.5) {
      signals.push({
        name: "mouse_natural_curves",
        weight: 0.4,
        detail: `Mouse path curvature ${b.mouseCurveScore.toFixed(
          2
        )} — natural human movement`,
      });
    }

    // Velocity variance: humans accelerate/decelerate, bots move at constant speed
    if (b.mouseVelocityVariance !== null) {
      if (b.mouseVelocityVariance < 0.001 && b.mouseMoveCount > 10) {
        signals.push({
          name: "mouse_constant_velocity",
          weight: -0.55,
          detail: `Mouse velocity variance ${b.mouseVelocityVariance} — constant speed, bot movement`,
        });
      } else if (b.mouseVelocityVariance > 0.1) {
        signals.push({
          name: "mouse_variable_velocity",
          weight: 0.25,
          detail: `Mouse velocity variance ${b.mouseVelocityVariance.toFixed(
            3
          )} — natural acceleration`,
        });
      }
    }
  }

  // ── 3. Scroll behavior ────────────────────────────────────────────────────
  if (b.scrollEventCount === 0 && b.observationWindowMs >= 4000) {
    // Not scrolling at all in 4+ seconds is unusual for real content browsing
    signals.push({
      name: "no_scroll",
      weight: -0.35,
      detail:
        "No scroll events in observation window — bot may be extracting without reading",
    });
  } else if (b.scrollEventCount > 0) {
    if (
      b.scrollVelocityVariance !== null &&
      b.scrollVelocityVariance < 0.001 &&
      b.scrollEventCount > 3
    ) {
      signals.push({
        name: "scroll_constant_velocity",
        weight: -0.45,
        detail:
          "Scroll velocity perfectly uniform — programmatic scrolling (window.scrollTo)",
      });
    } else if (
      b.scrollVelocityVariance !== null &&
      b.scrollVelocityVariance > 0.5
    ) {
      signals.push({
        name: "scroll_natural",
        weight: 0.25,
        detail: `Scroll has natural velocity variation (var=${b.scrollVelocityVariance.toFixed(
          2
        )})`,
      });
    }
  }

  // ── 4. Click anatomy — the most reliable single interaction signal ─────────
  if (b.clickCount > 0) {
    if (b.minClickDurationMs !== null) {
      if (b.minClickDurationMs < 10) {
        // All events fired within 10ms = impossible for human physiology
        signals.push({
          name: "click_instant",
          weight: -0.9,
          detail: `Fastest click: ${b.minClickDurationMs}ms mousedown→mouseup — physiologically impossible for humans (min ~80ms)`,
        });
        definitive = true;
        definitiveReason = definitiveReason ?? "instant_click";
      } else if (b.minClickDurationMs < 50) {
        signals.push({
          name: "click_very_fast",
          weight: -0.55,
          detail: `Fastest click: ${b.minClickDurationMs}ms — faster than typical human`,
        });
      } else if (
        b.minClickDurationMs >= 50 &&
        (b.avgClickDurationMs ?? 0) <= 300
      ) {
        signals.push({
          name: "click_duration_human",
          weight: 0.45,
          detail: `Click duration avg=${b.avgClickDurationMs?.toFixed(
            0
          )}ms, min=${b.minClickDurationMs}ms — human range`,
        });
      }
    }
  }

  // ── 5. Keyboard timing ────────────────────────────────────────────────────
  if (b.keydownCount > 2 && b.keyIntervalVarianceMs !== null) {
    if (b.keyIntervalVarianceMs < 5 && b.avgKeyIntervalMs !== null) {
      // Near-zero variance = page.type() with fixed delay
      signals.push({
        name: "keyboard_uniform_timing",
        weight: -0.7,
        detail: `Key interval variance ${b.keyIntervalVarianceMs}ms — bot typing with fixed delay`,
      });
    } else if (b.keyIntervalVarianceMs > 100) {
      signals.push({
        name: "keyboard_natural_timing",
        weight: 0.35,
        detail: `Key interval variance ${b.keyIntervalVarianceMs.toFixed(
          0
        )}ms — natural human typing rhythm`,
      });
    }

    // Impossibly fast typing: average < 20ms between keys = not human
    if (b.avgKeyIntervalMs !== null && b.avgKeyIntervalMs < 20) {
      signals.push({
        name: "keyboard_machine_speed",
        weight: -0.8,
        detail: `Average key interval ${b.avgKeyIntervalMs}ms — faster than any human typist`,
      });
    }
  }

  // ── 6. Form interaction sequence ──────────────────────────────────────────
  // Humans focus a field, type into it, then blur.
  // Bots often set .value directly — no focus, no blur, no input events.
  if (b.inputEventCount > 0) {
    if (b.inputFocusCount === 0) {
      signals.push({
        name: "input_without_focus",
        weight: -0.6,
        detail: `${b.inputEventCount} input events but no focus events — bot setting values directly`,
      });
    } else if (b.inputFocusCount > 0 && b.inputBlurCount > 0) {
      signals.push({
        name: "input_sequence_normal",
        weight: 0.25,
        detail: `focus(${b.inputFocusCount}) → input(${b.inputEventCount}) → blur(${b.inputBlurCount}) — normal human sequence`,
      });
    }
  }

  return scoreSignals(signals, definitive, definitiveReason, true);
}

// ─── Combine Phase 1 + Phase 2 ───────────────────────────────────────────────

/**
 * Merges Phase 1 (static) and Phase 2 (behavioral) results.
 *
 * Weight split:
 *   Phase 1: 40% — environment signals (can be faked by sophisticated bots)
 *   Phase 2: 60% — behavioral signals (hardest to fake convincingly)
 *
 * Override rules still apply — a definitive signal in either phase
 * immediately sets classification to bot regardless of weights.
 */
export function combinePhaseScores(
  phase1: BrowserAnalysisResult,
  phase2: BrowserAnalysisResult
): BrowserAnalysisResult {
  // Either phase definitive → combined is definitive
  if (phase1.definitive || phase2.definitive) {
    const reason = phase1.definitiveReason ?? phase2.definitiveReason;
    const allSignals = [...phase1.signals, ...phase2.signals];
    const maxBot = Math.max(
      ...allSignals.filter((s) => s.weight < 0).map((s) => Math.abs(s.weight)),
      0
    );
    return {
      classification: "bot",
      confidence: Math.min(0.99, 0.93 + maxBot * 0.06),
      botScore: Math.min(0.99, 0.9 + maxBot * 0.09),
      signals: allSignals,
      definitive: true,
      definitiveReason: reason,
      behavioralScored: true,
    };
  }

  // Weighted combination
  const combinedBotScore = phase1.botScore * 0.4 + phase2.botScore * 0.6;
  const allSignals = [...phase1.signals, ...phase2.signals];

  let classification: Classification;
  let confidence: number;

  if (combinedBotScore >= 0.6) {
    classification = "bot";
    confidence = Math.min(0.99, combinedBotScore);
  } else if (combinedBotScore <= 0.25) {
    classification = "human";
    confidence = Math.min(0.99, 1 - combinedBotScore);
  } else {
    classification = "unknown";
    confidence = 0.5;
  }

  return {
    classification,
    confidence,
    botScore: combinedBotScore,
    signals: allSignals,
    definitive: false,
    definitiveReason: null,
    behavioralScored: true,
  };
}

// ─── Internal scoring helper ──────────────────────────────────────────────────

function scoreSignals(
  signals: BrowserSignal[],
  definitive: boolean,
  definitiveReason: string | null,
  behavioralScored: boolean
): BrowserAnalysisResult {
  const botSignals = signals.filter((s) => s.weight < 0);
  const humanSignals = signals.filter((s) => s.weight > 0);
  const totalBot = botSignals.reduce((s, x) => s + Math.abs(x.weight), 0);
  const totalHuman = humanSignals.reduce((s, x) => s + x.weight, 0);
  const total = totalBot + totalHuman;
  const rawBotScore = total > 0 ? totalBot / total : 0.5;
  const maxBot =
    botSignals.length > 0
      ? Math.max(...botSignals.map((s) => Math.abs(s.weight)))
      : 0;
  const botScore = Math.min(1, rawBotScore * 0.5 + maxBot * 0.5);

  let classification: Classification;
  let confidence: number;

  if (definitive) {
    classification = "bot";
    confidence = Math.min(0.99, 0.9 + maxBot * 0.09);
  } else if (botScore >= 0.6) {
    classification = "bot";
    confidence = Math.min(0.99, botScore);
  } else if (botScore <= 0.25) {
    classification = "human";
    confidence = Math.min(0.99, 1 - botScore);
  } else {
    classification = "unknown";
    confidence = 0.5;
  }

  return {
    classification,
    confidence,
    botScore,
    signals,
    definitive,
    definitiveReason,
    behavioralScored,
  };
}
