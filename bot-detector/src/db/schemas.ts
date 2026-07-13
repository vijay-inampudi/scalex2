/**
 * MongoDB Schemas
 *
 * Two collections:
 *
 * 1. known_fingerprints — Reputation table
 *    Maps ja3/ja4 hashes → known client identity + classification.
 *    Seeded with known browsers and bots, updated over time.
 *    This is the lookup table for the scoring service.
 *
 * 2. fingerprint_observations — Event log
 *    Every single connection is logged here with its computed fingerprint
 *    and classification. This is the raw data feed for the NEXT LAYER
 *    (behavioral analysis). Time-series friendly structure.
 *
 * Schema design decisions:
 *  - Both ja3 and ja4 are indexed for fast lookup.
 *  - observationCount on known_fingerprints lets us track confidence growth.
 *  - The observation log uses a compound index on (timestamp + ip) for
 *    behavioral queries like "how many connections from this IP in last 5 min".
 *  - TTL index on observations: auto-expire after 30 days to control storage.
 *    Adjust the expireAfterSeconds value to your retention needs.
 */

import mongoose, { Document, Schema, Model, Types } from "mongoose";

// ─── Known Fingerprints ───────────────────────────────────────────────────────

export type ClientType =
  | "browser"
  | "http_library"
  | "headless_browser"
  | "bot_tool"
  | "unknown";

export type Classification = "human" | "bot" | "unknown";

export interface IKnownFingerprint extends Document {
  _id: Types.ObjectId;
  /** JA3 hash (32-char MD5) */
  ja3: string;
  /** JA4 fingerprint string */
  ja4: string;
  /** Human-readable client name, e.g. "Chrome 124 / Windows" */
  clientName: string;
  /** Category of client */
  clientType: ClientType;
  /** Human vs bot vs unknown */
  classification: Classification;
  /** 0.0–1.0: how confident we are in this classification */
  confidence: number;
  /** Where this fingerprint record came from, e.g. "manual_seed", "fps.sh", "observed" */
  source: string;
  /** When first seen / added */
  firstSeen: Date;
  /** When last seen in traffic */
  lastSeen: Date;
  /** How many times this fingerprint has been observed */
  observationCount: number;
  /** Optional notes, e.g. "JA3 deprecated — low confidence, use JA4" */
  notes?: string;
}

const KnownFingerprintSchema = new Schema<IKnownFingerprint>(
  {
    ja3: { type: String, required: true },
    ja4: { type: String, required: true },
    clientName: { type: String, required: true },
    clientType: {
      type: String,
      required: true,
      enum: [
        "browser",
        "http_library",
        "headless_browser",
        "bot_tool",
        "unknown",
      ],
    },
    classification: {
      type: String,
      required: true,
      enum: ["human", "bot", "unknown"],
      default: "unknown",
    },
    confidence: { type: Number, required: true, min: 0, max: 1, default: 0.5 },
    source: { type: String, required: true, default: "manual_seed" },
    firstSeen: { type: Date, required: true, default: Date.now },
    lastSeen: { type: Date, required: true, default: Date.now },
    observationCount: { type: Number, required: true, default: 1 },
    notes: { type: String },
  },
  {
    collection: "known_fingerprints",
    timestamps: false, // We manage firstSeen/lastSeen manually
  }
);

// Indexes: fast lookups by either hash
KnownFingerprintSchema.index({ ja3: 1 });
KnownFingerprintSchema.index({ ja4: 1 });
// Compound index for "find by both" (exact match on a single connection)
KnownFingerprintSchema.index({ ja3: 1, ja4: 1 }, { unique: false });

export const KnownFingerprint: Model<IKnownFingerprint> =
  mongoose.models.KnownFingerprint ||
  mongoose.model<IKnownFingerprint>("KnownFingerprint", KnownFingerprintSchema);

// ─── Fingerprint Observations ─────────────────────────────────────────────────

export interface IFingerprintObservation extends Document {
  _id: Types.ObjectId;
  /** Timestamp of this connection */
  timestamp: Date;
  /** Client IP address */
  ip: string;
  /** Port the connection came in on */
  port: number;
  /** JA3 hash computed for this connection */
  ja3Hash: string;
  /** JA3 raw string (pre-hash) — for debugging */
  ja3Raw: string;
  /** JA4 fingerprint */
  ja4: string;
  /** JA4_r (original order variant) */
  ja4r: string;
  /** Classification result for this connection */
  classification: Classification;
  /** Confidence score at time of classification */
  confidence: number;
  /** Matched client name if known, null if 'unknown' */
  matchedClient: string | null;
  /** SNI hostname if present */
  sniHostname: string | null;
  /** ALPN protocols offered */
  alpnProtocols: string[];
  /** TLS version string (e.g. "13", "12") */
  tlsVersion: string;
  /** Number of cipher suites offered */
  cipherCount: number;
  /** Number of extensions offered */
  extensionCount: number;
  /**
   * Was fingerprint classification from in-memory cache?
   * (i.e., second+ request on same TLS connection)
   */
  fromConnectionCache: boolean;
}

const FingerprintObservationSchema = new Schema<IFingerprintObservation>(
  {
    timestamp: { type: Date, required: true, default: Date.now },
    ip: { type: String, required: true },
    port: { type: Number, required: true },
    ja3Hash: { type: String, required: true },
    ja3Raw: { type: String, required: true },
    ja4: { type: String, required: true },
    ja4r: { type: String, required: true },
    classification: {
      type: String,
      required: true,
      enum: ["human", "bot", "unknown"],
    },
    confidence: { type: Number, required: true, min: 0, max: 1 },
    matchedClient: { type: String, default: null },
    sniHostname: { type: String, default: null },
    alpnProtocols: { type: [String], default: [] },
    tlsVersion: { type: String, required: true },
    cipherCount: { type: Number, required: true },
    extensionCount: { type: Number, required: true },
    fromConnectionCache: { type: Boolean, required: true, default: false },
  },
  {
    collection: "fingerprint_observations",
    timestamps: false,
  }
);

// ── Indexes for behavioral analysis queries ──────────────────────────────────
// "How many requests from this IP in the last N minutes?" — used by Layer 2
FingerprintObservationSchema.index({ ip: 1, timestamp: -1 });
// "All observations of this fingerprint over time" — for reputation scoring
FingerprintObservationSchema.index({ ja3Hash: 1, timestamp: -1 });
FingerprintObservationSchema.index({ ja4: 1, timestamp: -1 });
// General time-based queries
FingerprintObservationSchema.index({ timestamp: -1 });

// TTL index: auto-expire observations after 30 days to control storage.
// Increase expireAfterSeconds for longer behavioral analysis windows.
// Remove this index entirely if you want to keep all observations forever.
FingerprintObservationSchema.index(
  { timestamp: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60, name: "ttl_30days" }
);

export const FingerprintObservation: Model<IFingerprintObservation> =
  mongoose.models.FingerprintObservation ||
  mongoose.model<IFingerprintObservation>(
    "FingerprintObservation",
    FingerprintObservationSchema
  );
