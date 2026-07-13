/**
 * Layer 2 MongoDB Schemas
 *
 * Adds two new collections on top of the Layer 1 schemas:
 *
 * 1. behavior_sessions
 *    Tracks per-IP session state for behavioral analysis.
 *    One document per IP, updated on every request.
 *    Answers: "how is this IP behaving over time?"
 *
 * 2. request_observations
 *    More detailed per-request log than Layer 1's fingerprint_observations.
 *    Includes header analysis results and behavioral scores.
 *    Used by behavioral analyzer to query recent history.
 *    TTL: 24 hours (shorter than fingerprint_observations — behavior is only
 *    meaningful in short windows).
 */

import mongoose, { Document, Schema, Model, Types } from "mongoose";
import { Classification } from "./schemas";

// ─── Behavior Session ─────────────────────────────────────────────────────────

export interface IBehaviorSession extends Document {
  _id: Types.ObjectId;
  /** Client IP address — one document per IP */
  ip: string;
  /** When this session record was first created */
  firstSeen: Date;
  /** When the most recent request came in */
  lastSeen: Date;
  /** Total request count in this session window */
  requestCount: number;
  /** Requests in the last 60 seconds (rolling) */
  requestsLastMinute: number;
  /** Requests in the last 10 minutes (rolling) */
  requestsLast10Min: number;
  /** All unique paths requested */
  pathsSeen: string[];
  /** Count of unique paths (denormalized for fast queries) */
  uniquePathCount: number;
  /** All unique User-Agents seen from this IP */
  userAgentsSeen: string[];
  /** Count of distinct User-Agents (> 1 is suspicious) */
  uniqueUserAgentCount: number;
  /** Timestamps of last N requests (for velocity calculation) */
  recentTimestamps: Date[];
  /** Minimum gap between consecutive requests in ms (very small = bot) */
  minRequestGapMs: number;
  /** Average gap between consecutive requests in ms */
  avgRequestGapMs: number;
  /** Whether this IP has been flagged as a bot by Layer 2 */
  behaviorClassification: Classification;
  /** Confidence in behavioral classification */
  behaviorConfidence: number;
  /** Whether this IP has hit any honeypot paths */
  hitHoneypot: boolean;
  /** Honeypot path hit, if any */
  honeypotPath: string | null;
  /** Count of requests with no Referer on non-first-page loads */
  noRefererCount: number;
  /** Count of direct API/endpoint hits without navigation context */
  directApiHitCount: number;
}

const BehaviorSessionSchema = new Schema<IBehaviorSession>(
  {
    ip: { type: String, required: true, unique: true },
    firstSeen: { type: Date, required: true, default: Date.now },
    lastSeen: { type: Date, required: true, default: Date.now },
    requestCount: { type: Number, required: true, default: 0 },
    requestsLastMinute: { type: Number, required: true, default: 0 },
    requestsLast10Min: { type: Number, required: true, default: 0 },
    pathsSeen: { type: [String], default: [] },
    uniquePathCount: { type: Number, required: true, default: 0 },
    userAgentsSeen: { type: [String], default: [] },
    uniqueUserAgentCount: { type: Number, required: true, default: 1 },
    recentTimestamps: { type: [Date], default: [] },
    minRequestGapMs: { type: Number, required: true, default: Infinity },
    avgRequestGapMs: { type: Number, required: true, default: 0 },
    behaviorClassification: {
      type: String,
      enum: ["human", "bot", "unknown"],
      default: "unknown",
    },
    behaviorConfidence: { type: Number, min: 0, max: 1, default: 0 },
    hitHoneypot: { type: Boolean, default: false },
    honeypotPath: { type: String, default: null },
    noRefererCount: { type: Number, default: 0 },
    directApiHitCount: { type: Number, default: 0 },
  },
  {
    collection: "behavior_sessions",
    timestamps: false,
  }
);

BehaviorSessionSchema.index({ ip: 1 }, { unique: true });
BehaviorSessionSchema.index({ lastSeen: -1 });
BehaviorSessionSchema.index({
  behaviorClassification: 1,
  behaviorConfidence: -1,
});

// TTL: expire sessions that haven't been active for 24 hours
BehaviorSessionSchema.index(
  { lastSeen: 1 },
  { expireAfterSeconds: 24 * 60 * 60, name: "ttl_sessions_24h" }
);

export const BehaviorSession: Model<IBehaviorSession> =
  mongoose.models.BehaviorSession ||
  mongoose.model<IBehaviorSession>("BehaviorSession", BehaviorSessionSchema);

// ─── Request Observation (Layer 2 detailed log) ───────────────────────────────

export interface IRequestObservation extends Document {
  _id: Types.ObjectId;
  timestamp: Date;
  ip: string;
  method: string;
  path: string;
  /** Sanitized query string (keys only, no values — avoid logging PII) */
  queryKeys: string[];
  userAgent: string | null;
  referer: string | null;
  /** sec-fetch-site value */
  secFetchSite: string | null;
  /** sec-fetch-mode value */
  secFetchMode: string | null;
  /** Whether sec-ch-ua was present */
  hadSecChua: boolean;
  /** Header analysis classification */
  headerClassification: Classification;
  /** Header analysis confidence */
  headerConfidence: number;
  /** Raw bot score from header analysis */
  headerBotScore: number;
  /** Behavioral analysis classification at time of this request */
  behaviorClassification: Classification;
  /** Behavioral analysis confidence */
  behaviorConfidence: number;
  /** Combined Layer 1 + 2 classification */
  combinedClassification: Classification;
  /** Combined confidence */
  combinedConfidence: number;
  /** Time since previous request from this IP in ms (null if first request) */
  gapFromPreviousMs: number | null;
  /** JA4 from Layer 1 (null if not available) */
  ja4: string | null;
}

const RequestObservationSchema = new Schema<IRequestObservation>(
  {
    timestamp: { type: Date, required: true, default: Date.now },
    ip: { type: String, required: true },
    method: { type: String, required: true },
    path: { type: String, required: true },
    queryKeys: { type: [String], default: [] },
    userAgent: { type: String, default: null },
    referer: { type: String, default: null },
    secFetchSite: { type: String, default: null },
    secFetchMode: { type: String, default: null },
    hadSecChua: { type: Boolean, required: true, default: false },
    headerClassification: {
      type: String,
      enum: ["human", "bot", "unknown"],
      required: true,
    },
    headerConfidence: { type: Number, min: 0, max: 1, required: true },
    headerBotScore: { type: Number, min: 0, max: 1, required: true },
    behaviorClassification: {
      type: String,
      enum: ["human", "bot", "unknown"],
      required: true,
    },
    behaviorConfidence: { type: Number, min: 0, max: 1, required: true },
    combinedClassification: {
      type: String,
      enum: ["human", "bot", "unknown"],
      required: true,
    },
    combinedConfidence: { type: Number, min: 0, max: 1, required: true },
    gapFromPreviousMs: { type: Number, default: null },
    ja4: { type: String, default: null },
  },
  {
    collection: "request_observations",
    timestamps: false,
  }
);

RequestObservationSchema.index({ ip: 1, timestamp: -1 });
RequestObservationSchema.index({ timestamp: -1 });
RequestObservationSchema.index({ combinedClassification: 1, timestamp: -1 });

// TTL: 24 hours — behavioral signals are only meaningful in short windows
RequestObservationSchema.index(
  { timestamp: 1 },
  { expireAfterSeconds: 24 * 60 * 60, name: "ttl_requests_24h" }
);

export const RequestObservation: Model<IRequestObservation> =
  mongoose.models.RequestObservation ||
  mongoose.model<IRequestObservation>(
    "RequestObservation",
    RequestObservationSchema
  );
