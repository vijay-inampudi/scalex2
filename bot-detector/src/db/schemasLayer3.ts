/**
 * Layer 3 MongoDB Schema — Browser Environment + Behavioral Fingerprint Sessions
 *
 * Stores both Phase 1 (static environment) and Phase 2 (behavioral) data.
 * Phase 1 arrives ~200ms after page load. Phase 2 arrives ~5 seconds later.
 *
 * The session is initially created by Phase 1 with behavioralSignals = null.
 * Phase 2 updates the same session document (by reading the fp_session cookie)
 * with behavioral signals and recalculates classification.
 */

import mongoose, { Document, Schema, Model, Types } from "mongoose";
import { Classification } from "./schemas";

// ─── Behavioral Signals Sub-Document ─────────────────────────────────────────

export interface IBehavioralSignals {
  observationWindowMs: number;

  // Mouse
  mouseMoveCount: number;
  mousePathDistancePx: number;
  /**
   * Accumulated angular curvature of the mouse path.
   * Humans move in natural curves → score > 1.0 over 5 seconds.
   * Bots move in straight lines or teleport → score ≈ 0.
   */
  mouseCurveScore: number;
  /** Variance of per-segment mouse velocity. Humans vary; bots are uniform. */
  mouseVelocityVariance: number | null;
  firstMouseMoveMs: number | null;

  // Scroll
  scrollEventCount: number;
  scrollTotalPx: number;
  scrollVelocityVariance: number | null;
  firstScrollMs: number | null;

  // Click anatomy
  clickCount: number;
  /**
   * Average mousedown→mouseup duration in ms.
   * Real humans: 80–250ms.  Bots: < 10ms (all events fire in one tick).
   */
  avgClickDurationMs: number | null;
  minClickDurationMs: number | null;
  firstClickMs: number | null;

  // Keyboard timing
  keydownCount: number;
  avgKeyIntervalMs: number | null;
  /**
   * Variance of inter-key intervals.
   * Human typing has high variance (natural rhythm).
   * page.type() with fixed delay has near-zero variance.
   */
  keyIntervalVarianceMs: number | null;
  firstKeyMs: number | null;

  // Form interaction sequence
  inputFocusCount: number;
  inputBlurCount: number;
  inputEventCount: number;

  // Summary
  hadAnyInteraction: boolean;
  firstInteractionMs: number | null;
}

const BehavioralSignalsSchema = new Schema<IBehavioralSignals>(
  {
    observationWindowMs: { type: Number, default: 0 },
    mouseMoveCount: { type: Number, default: 0 },
    mousePathDistancePx: { type: Number, default: 0 },
    mouseCurveScore: { type: Number, default: 0 },
    mouseVelocityVariance: { type: Number, default: null },
    firstMouseMoveMs: { type: Number, default: null },
    scrollEventCount: { type: Number, default: 0 },
    scrollTotalPx: { type: Number, default: 0 },
    scrollVelocityVariance: { type: Number, default: null },
    firstScrollMs: { type: Number, default: null },
    clickCount: { type: Number, default: 0 },
    avgClickDurationMs: { type: Number, default: null },
    minClickDurationMs: { type: Number, default: null },
    firstClickMs: { type: Number, default: null },
    keydownCount: { type: Number, default: 0 },
    avgKeyIntervalMs: { type: Number, default: null },
    keyIntervalVarianceMs: { type: Number, default: null },
    firstKeyMs: { type: Number, default: null },
    inputFocusCount: { type: Number, default: 0 },
    inputBlurCount: { type: Number, default: 0 },
    inputEventCount: { type: Number, default: 0 },
    hadAnyInteraction: { type: Boolean, default: false },
    firstInteractionMs: { type: Number, default: null },
  },
  { _id: false }
);

// ─── Main Session Document ────────────────────────────────────────────────────

export interface IBrowserFingerprintSession extends Document {
  _id: Types.ObjectId;
  sessionToken: string;
  ip: string;
  createdAt: Date;
  behavioralReceived: boolean;

  // Phase 1: static environment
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

  // Phase 2: behavioral
  behavioralSignals: IBehavioralSignals | null;

  // Analysis
  classification: Classification;
  confidence: number;
  botScore: number;
  botSignals: string[];
  humanSignals: string[];
}

const BrowserFingerprintSessionSchema = new Schema<IBrowserFingerprintSession>(
  {
    sessionToken: { type: String, required: true, unique: true },
    ip: { type: String, required: true },
    createdAt: { type: Date, required: true, default: Date.now },
    behavioralReceived: { type: Boolean, default: false },

    canvasHash: { type: String, default: null },
    webglRenderer: { type: String, default: null },
    webglVendor: { type: String, default: null },
    webglHash: { type: String, default: null },
    jsUserAgent: { type: String, default: null },
    platform: { type: String, default: null },
    language: { type: String, default: null },
    languages: { type: [String], default: [] },
    hardwareConcurrency: { type: Number, default: null },
    deviceMemory: { type: Number, default: null },
    screenResolution: { type: String, default: null },
    devicePixelRatio: { type: Number, default: null },
    maxTouchPoints: { type: Number, default: null },
    timezone: { type: String, default: null },
    fontsDetected: { type: [String], default: [] },
    pluginCount: { type: Number, default: null },
    audioHash: { type: String, default: null },
    webdriverPresent: { type: Boolean, default: false },
    chromePresentInWindow: { type: Boolean, default: false },
    notificationsPermission: { type: String, default: null },
    timingPrecision: { type: Number, default: null },
    botGlobalsDetected: { type: [String], default: [] },

    behavioralSignals: { type: BehavioralSignalsSchema, default: null },

    classification: {
      type: String,
      enum: ["human", "bot", "unknown"],
      required: true,
    },
    confidence: { type: Number, min: 0, max: 1, required: true },
    botScore: { type: Number, min: 0, max: 1, required: true },
    botSignals: { type: [String], default: [] },
    humanSignals: { type: [String], default: [] },
  },
  { collection: "browser_fingerprint_sessions", timestamps: false }
);

BrowserFingerprintSessionSchema.index({ sessionToken: 1 }, { unique: true });
BrowserFingerprintSessionSchema.index({ ip: 1, createdAt: -1 });
BrowserFingerprintSessionSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 4 * 60 * 60, name: "ttl_sessions_4h" }
);

export const BrowserFingerprintSession: Model<IBrowserFingerprintSession> =
  mongoose.models.BrowserFingerprintSession ||
  mongoose.model<IBrowserFingerprintSession>(
    "BrowserFingerprintSession",
    BrowserFingerprintSessionSchema
  );
