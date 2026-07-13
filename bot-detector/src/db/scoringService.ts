/**
 * Fingerprint Scoring Service
 *
 * Queries the known_fingerprints collection to classify a fingerprint.
 * Uses an in-memory LRU cache to avoid hitting MongoDB on every connection
 * for the same recurring fingerprint (e.g. the same browser version hitting
 * your site thousands of times per hour).
 *
 * Cache design:
 *  - Key: "ja3:HASH" or "ja4:FINGERPRINT"
 *  - TTL: 5 minutes (configurable) — balances freshness vs DB load
 *  - Size: 1000 entries max — covers most real-world traffic patterns
 *  - Write-through: new observations always write to MongoDB regardless of cache
 *
 * Classification priority:
 *  1. Exact JA4 match (most specific, most reliable)
 *  2. Exact JA3 match (fallback, less reliable)
 *  3. Unknown (NOT the same as "bot" — see note below)
 *
 * ⚠️  IMPORTANT: "unknown" ≠ "bot"
 * An unrecognized fingerprint should NOT be auto-blocked or treated as
 * suspicious. Reasons:
 *  - New browser versions constantly produce new fingerprints
 *  - Corporate proxies, unusual OS/browser combos, privacy browsers (Brave,
 *    Tor) all produce novel fingerprints
 *  - This is a DETECTION SIGNAL, not a firewall rule
 * Auto-blocking unknowns would cause significant false positives.
 * The blocking decision is deferred to a later layer that combines
 * JA3/JA4 + behavioral signals + IP reputation.
 */

import { LRUCache } from "lru-cache";
import {
  KnownFingerprint,
  FingerprintObservation,
  Classification,
  IKnownFingerprint,
} from "./schemas";
import { isDBConnected } from "./connection";
import { FingerprintResult } from "../fingerprint/engine";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ScoringResult {
  fingerprint: {
    ja3: string;
    ja4: string;
    ja3Raw: string;
  };
  classification: Classification;
  /** 0.0–1.0 confidence in the classification */
  confidence: number;
  /** Name of the matched client, e.g. "Chrome 124 / Windows 10" */
  matchedClient: string | null;
  /** Whether we found an exact match in the DB */
  matched: boolean;
  /** Which hash matched — "ja4", "ja3", or null */
  matchedOn: "ja4" | "ja3" | null;
}

export interface ObservationInput {
  ip: string;
  port: number;
  fingerprint: FingerprintResult;
  scoring: ScoringResult;
}

// ─── LRU Cache ────────────────────────────────────────────────────────────────

const CACHE_MAX_SIZE = 1000;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const fingerprintCache = new LRUCache<string, ScoringResult>({
  max: CACHE_MAX_SIZE,
  ttl: CACHE_TTL_MS,
});

// ─── Scoring Function ─────────────────────────────────────────────────────────

/**
 * Classifies a fingerprint by looking it up in MongoDB (with LRU cache).
 * Never throws — returns 'unknown' on any error (DB down, etc.).
 */
export async function scoreFingerprint(
  ja3Hash: string,
  ja4: string
): Promise<ScoringResult> {
  // ── Cache check (JA4 first — most specific) ─────────────────────────────
  const cacheKeyJA4 = `ja4:${ja4}`;
  const cached = fingerprintCache.get(cacheKeyJA4);
  if (cached) return cached;

  // Fallback unknown result — used when DB is down or no match found
  const unknownResult: ScoringResult = {
    fingerprint: { ja3: ja3Hash, ja4, ja3Raw: "" },
    classification: "unknown",
    confidence: 0,
    matchedClient: null,
    matched: false,
    matchedOn: null,
  };

  if (!isDBConnected()) {
    // DB unavailable — degrade gracefully, don't block the request
    return unknownResult;
  }

  try {
    // ── JA4 lookup (preferred) ─────────────────────────────────────────────
    let match = await KnownFingerprint.findOne({ ja4 }, null, { lean: true });

    let matchedOn: "ja4" | "ja3" | null = match ? "ja4" : null;

    // ── JA3 fallback lookup ─────────────────────────────────────────────────
    if (!match) {
      match = await KnownFingerprint.findOne({ ja3: ja3Hash }, null, {
        lean: true,
      });
      matchedOn = match ? "ja3" : null;
    }

    const result: ScoringResult = match
      ? {
          fingerprint: { ja3: ja3Hash, ja4, ja3Raw: "" },
          classification: match.classification,
          confidence: match.confidence,
          matchedClient: match.clientName,
          matched: true,
          matchedOn,
        }
      : unknownResult;

    // ── Update observation count if matched ────────────────────────────────
    if (match) {
      // Fire-and-forget update — don't await, don't block the request
      KnownFingerprint.findByIdAndUpdate(match._id, {
        $inc: { observationCount: 1 },
        $set: { lastSeen: new Date() },
      }).catch(() => {
        /* non-critical */
      });
    }

    // ── Cache the result ───────────────────────────────────────────────────
    fingerprintCache.set(cacheKeyJA4, result);

    return result;
  } catch (err) {
    console.error("[Scoring] DB lookup failed:", err);
    return unknownResult;
  }
}

// ─── Observation Logger ───────────────────────────────────────────────────────

/**
 * Writes a fingerprint observation to MongoDB.
 * Called on every incoming connection.
 * Fire-and-forget: does NOT await — never blocks the request.
 *
 * The observation log is the raw data feed for Layer 2 (behavioral analysis).
 * It answers questions like:
 *  - "Has this IP sent 1000 requests in the last minute?" (rate limiting signal)
 *  - "Is this fingerprint always paired with the same IP?" (proxy/bot signal)
 *  - "Does this 'browser' fingerprint appear at non-human speeds?" (timing signal)
 */
export function logObservation(input: ObservationInput): void {
  if (!isDBConnected()) return;

  const { ip, port, fingerprint, scoring } = input;
  const { ja3, ja4 } = fingerprint;
  const hello = fingerprint.parsedHello;

  // Determine TLS version from JA4 prefix (already computed)
  const tlsVersion = fingerprint.ja4.prefix.slice(1, 3); // e.g. "13" from "t13d1516h2"

  const observation = new FingerprintObservation({
    timestamp: fingerprint.computedAt,
    ip,
    port,
    ja3Hash: ja3.hash,
    ja3Raw: ja3.rawString,
    ja4: ja4.fingerprint,
    ja4r: ja4.raw,
    classification: scoring.classification,
    confidence: scoring.confidence,
    matchedClient: scoring.matchedClient,
    sniHostname: hello.sniHostname,
    alpnProtocols: hello.alpnProtocols,
    tlsVersion,
    cipherCount: hello.cipherSuites.length,
    extensionCount: hello.extensionTypes.length,
    fromConnectionCache: fingerprint.fromCache,
  });

  // Fire-and-forget — write failure must never affect the request
  observation.save().catch((err: Error) => {
    console.error("[Scoring] Failed to log observation:", err.message);
  });
}

// ─── Cache Management ─────────────────────────────────────────────────────────

/** Clears the in-memory LRU cache (useful for testing) */
export function clearCache(): void {
  fingerprintCache.clear();
}

/** Returns current cache stats */
export function getCacheStats(): { size: number; maxSize: number } {
  return { size: fingerprintCache.size, maxSize: CACHE_MAX_SIZE };
}
