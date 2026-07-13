/**
 * Behavioral Analyzer — Layer 2b
 *
 * Analyzes request behavior over time for a given IP address.
 * Uses the behavior_sessions collection (updated on every request) to
 * detect patterns that are impossible for bots to hide:
 *
 *  - Request velocity (50 requests/minute is not human)
 *  - Minimum request gap (< 50ms between requests is machine-speed)
 *  - User-Agent consistency (bots sometimes rotate UAs, humans don't)
 *  - Navigation patterns (bots often skip directly to API endpoints)
 *  - Honeypot detection (bots crawl hidden links, humans can't see them)
 *  - Path diversity (bots systematically enumerate; humans browse naturally)
 *  - Referer consistency (bots often make requests with no Referer context)
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 * Per-request flow:
 *  1. Read current session for this IP from MongoDB (or create new)
 *  2. Update session state (timestamps, path list, velocities)
 *  3. Run behavioral checks against updated state
 *  4. Write updated session back (upsert)
 *  5. Return BehaviorAnalysisResult
 *
 * All MongoDB writes are fire-and-forget. A DB failure returns 'unknown'
 * and never blocks the request.
 *
 * ─── Honeypot paths ──────────────────────────────────────────────────────────
 *
 * Add CSS-invisible links on your pages pointing to these paths.
 * Any request to them is definitively a bot (real users cannot click
 * invisible links, and no legitimate browser navigates to them directly).
 *
 * Configure in HONEYPOT_PATHS below, or pass via constructor.
 */

import { BehaviorSession, IBehaviorSession } from "../db/schemasLayer2";
import { isDBConnected } from "../db/connection";
import { Classification } from "../db/schemas";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BehaviorSignal {
  name: string;
  /** positive = human, negative = bot */
  weight: number;
  detail: string;
}

export interface BehaviorAnalysisResult {
  classification: Classification;
  confidence: number;
  /** Raw bot score 0–1 */
  botScore: number;
  signals: BehaviorSignal[];
  sessionStats: {
    requestCount: number;
    requestsLastMinute: number;
    minRequestGapMs: number;
    avgRequestGapMs: number;
    uniquePathCount: number;
    uniqueUserAgentCount: number;
    hitHoneypot: boolean;
    /** True only when 2+ sub-50ms gaps occurred in the last minute (sustained automation) */
    machineSpeedSustained: boolean;
  };
}

// ─── Configuration ────────────────────────────────────────────────────────────

/**
 * Honeypot paths — add invisible links to these in your HTML.
 * Any request to these is definitively a bot.
 *
 * Example HTML (the link is invisible to users):
 *   <a href="/trap/newsletter" style="display:none" tabindex="-1" aria-hidden="true"></a>
 *
 * Add as many as you like. The more traps, the higher catch rate.
 */
export const HONEYPOT_PATHS = new Set([
  "/trap/newsletter",
  "/trap/sitemap-internal.xml",
  "/trap/admin-login",
  "/trap/api-keys",
  "/.env",
  "/wp-admin",
  "/wp-login.php",
  "/phpmyadmin",
  "/admin/config",
  "/api/internal/users",
]);

/**
 * Paths that bots commonly probe directly without navigating there.
 * Not as definitive as honeypots, but adds signal.
 */
const BOT_PROBE_PATTERNS = [
  /\/\.git\//,
  /\/\.env/,
  /\/config\.json$/,
  /\/package\.json$/,
  /\/server\.js$/,
  /\/api\/v\d+\/admin/,
  /\/xmlrpc\.php$/,
  /\/cgi-bin\//,
];

/** Max number of recent timestamps to keep in session (sliding window) */
const MAX_RECENT_TIMESTAMPS = 60;

/** How long to consider a session "active" for velocity calculations */
const VELOCITY_WINDOW_MS = 60 * 1000; // 1 minute
const VELOCITY_WINDOW_10MIN_MS = 10 * 60 * 1000; // 10 minutes

// ─── Thresholds ───────────────────────────────────────────────────────────────

const THRESHOLDS = {
  /** Requests per minute above this = definitely bot */
  requestsPerMinuteCritical: 60,
  /** Requests per minute above this = suspicious */
  requestsPerMinuteSuspicious: 20,
  /** Minimum gap below this (ms) = machine speed */
  minGapCriticalMs: 50,
  /** Minimum gap below this (ms) = suspicious */
  minGapSuspiciousMs: 200,
  /** More than this many unique User-Agents from one IP = suspicious */
  maxUniqueUserAgents: 3,
  /** More than this many unique paths in a short window = suspicious scraping */
  pathDiversitySuspicious: 30,
  /** API hits without any navigation = likely bot */
  directApiHitsSuspicious: 5,
};

// ─── Main Analysis Function ───────────────────────────────────────────────────

/**
 * Analyzes behavioral signals for a given IP.
 * Updates the session state in MongoDB as a side effect.
 *
 * @param ip       - Client IP address
 * @param path     - Request path (normalized, no query string)
 * @param userAgent - User-Agent header value
 * @param referer  - Referer header value
 * @param secFetchSite - sec-fetch-site value (helps classify navigation vs API)
 */
export async function analyzeBehavior(
  ip: string,
  path: string,
  userAgent: string | null,
  referer: string | null,
  secFetchSite: string | null
): Promise<BehaviorAnalysisResult> {
  const unknownResult: BehaviorAnalysisResult = {
    classification: "unknown",
    confidence: 0,
    botScore: 0.5,
    signals: [],
    sessionStats: {
      requestCount: 0,
      requestsLastMinute: 0,
      minRequestGapMs: Infinity,
      avgRequestGapMs: 0,
      uniquePathCount: 0,
      uniqueUserAgentCount: 1,
      hitHoneypot: false,
      machineSpeedSustained: false,
    },
  };

  if (!isDBConnected()) return unknownResult;

  try {
    const now = new Date();

    // ── Load or initialize session ──────────────────────────────────────────
    let session = await BehaviorSession.findOne({ ip });

    if (!session) {
      session = new BehaviorSession({
        ip,
        firstSeen: now,
        lastSeen: now,
        requestCount: 0,
        recentTimestamps: [],
        pathsSeen: [],
        userAgentsSeen: userAgent ? [userAgent] : [],
        minRequestGapMs: Infinity,
        avgRequestGapMs: 0,
      });
    }

    // ── Update timing metrics ───────────────────────────────────────────────

    // Add current timestamp to sliding window
    session.recentTimestamps.push(now);
    // Keep only the last MAX_RECENT_TIMESTAMPS entries
    if (session.recentTimestamps.length > MAX_RECENT_TIMESTAMPS) {
      session.recentTimestamps = session.recentTimestamps.slice(
        -MAX_RECENT_TIMESTAMPS
      );
    }

    // ── Velocity calculations ───────────────────────────────────────────────
    const cutoff1Min = new Date(now.getTime() - VELOCITY_WINDOW_MS);
    const cutoff10Min = new Date(now.getTime() - VELOCITY_WINDOW_10MIN_MS);

    session.requestsLastMinute = session.recentTimestamps.filter(
      (t) => t >= cutoff1Min
    ).length;

    session.requestsLast10Min = session.recentTimestamps.filter(
      (t) => t >= cutoff10Min
    ).length;

    // ── Windowed gap analysis ────────────────────────────────────────────────
    // Compute min/avg gap ONLY over requests in the last minute, so a single
    // historical burst can never permanently condemn an IP — old gaps age out
    // as the window slides. Also count how many recent gaps are machine-speed:
    // a lone sub-50ms gap is normal browser parallelism, several is automation.
    const recentForGaps = session.recentTimestamps
      .filter((t) => t >= cutoff1Min)
      .map((t) => t.getTime())
      .sort((a, b) => a - b);
    const recentGaps: number[] = [];
    for (let i = 1; i < recentForGaps.length; i++) {
      recentGaps.push(recentForGaps[i] - recentForGaps[i - 1]);
    }
    const machineSpeedGapCount = recentGaps.filter(
      (g) => g < THRESHOLDS.minGapCriticalMs
    ).length;
    // Sustained machine speed = 2+ sub-50ms gaps in the last minute
    const machineSpeedSustained = machineSpeedGapCount >= 2;
    session.minRequestGapMs = recentGaps.length
      ? Math.min(...recentGaps)
      : Infinity;
    session.avgRequestGapMs = recentGaps.length
      ? recentGaps.reduce((a, b) => a + b, 0) / recentGaps.length
      : 0;

    // ── Path tracking ───────────────────────────────────────────────────────
    const normalizedPath = path.split("?")[0].toLowerCase(); // strip query string

    if (!session.pathsSeen.includes(normalizedPath)) {
      session.pathsSeen.push(normalizedPath);
      // Cap stored paths at 200 to avoid document bloat
      if (session.pathsSeen.length > 200) {
        session.pathsSeen = session.pathsSeen.slice(-200);
      }
    }
    session.uniquePathCount = session.pathsSeen.length;

    // ── User-Agent tracking ─────────────────────────────────────────────────
    if (userAgent && !session.userAgentsSeen.includes(userAgent)) {
      session.userAgentsSeen.push(userAgent);
    }
    session.uniqueUserAgentCount = session.userAgentsSeen.length;

    // ── Honeypot detection ──────────────────────────────────────────────────
    if (HONEYPOT_PATHS.has(normalizedPath)) {
      session.hitHoneypot = true;
      session.honeypotPath = normalizedPath;
    }

    // ── Direct API hit tracking ─────────────────────────────────────────────
    // A request is a "direct API hit" if:
    //  - it targets an API-like path
    //  - AND has no Referer (not navigated there from within the site)
    //  - AND sec-fetch-site is 'none' or absent (not a same-site request)
    const isApiPath = /^\/api\//.test(normalizedPath);
    const isDirectHit =
      isApiPath && !referer && (secFetchSite === "none" || !secFetchSite);
    if (isDirectHit) {
      session.directApiHitCount = (session.directApiHitCount || 0) + 1;
    }

    // ── Referer absence tracking ────────────────────────────────────────────
    if (!referer && session.requestCount > 1) {
      session.noRefererCount = (session.noRefererCount || 0) + 1;
    }

    // ── Update counters ─────────────────────────────────────────────────────
    session.requestCount += 1;
    session.lastSeen = now;

    // ── Save session (fire-and-forget) ──────────────────────────────────────
    session.save().catch((err: Error) => {
      console.error("[Behavior] Session save failed (non-fatal):", err.message);
    });

    // ── Build behavioral signals ────────────────────────────────────────────
    const signals: BehaviorSignal[] = [];

    // Signal 1: Honeypot hit — definitive
    if (session.hitHoneypot) {
      signals.push({
        name: "honeypot_hit",
        weight: -1.0,
        detail: `Hit honeypot path: ${session.honeypotPath}`,
      });
    }

    // Signal 2: Bot probe paths
    const isBotProbePath = BOT_PROBE_PATTERNS.some((p) =>
      p.test(normalizedPath)
    );
    if (isBotProbePath) {
      signals.push({
        name: "bot_probe_path",
        weight: -0.8,
        detail: `Request to known bot-probed path: ${normalizedPath}`,
      });
    }

    // Signal 3: Request velocity (requests per minute)
    if (session.requestsLastMinute >= THRESHOLDS.requestsPerMinuteCritical) {
      signals.push({
        name: "velocity_critical",
        weight: -0.9,
        detail: `${session.requestsLastMinute} requests in last 60s — clearly machine-speed`,
      });
    } else if (
      session.requestsLastMinute >= THRESHOLDS.requestsPerMinuteSuspicious
    ) {
      signals.push({
        name: "velocity_high",
        weight: -0.5,
        detail: `${session.requestsLastMinute} requests/min — above human browsing speed`,
      });
    } else if (session.requestsLastMinute <= 5 && session.requestCount > 1) {
      signals.push({
        name: "velocity_normal",
        weight: 0.15,
        detail: `${session.requestsLastMinute} requests/min — normal human pace`,
      });
    }

    // Signal 4: Minimum gap between requests
    if (session.minRequestGapMs !== Infinity) {
      if (session.minRequestGapMs < THRESHOLDS.minGapCriticalMs) {
        signals.push({
          name: "min_gap_machine_speed",
          weight: -0.85,
          detail: `Fastest gap between requests: ${session.minRequestGapMs}ms — machine speed`,
        });
      } else if (session.minRequestGapMs < THRESHOLDS.minGapSuspiciousMs) {
        signals.push({
          name: "min_gap_suspicious",
          weight: -0.35,
          detail: `Fastest gap: ${session.minRequestGapMs}ms — faster than typical human`,
        });
      } else if (session.minRequestGapMs > 2000) {
        signals.push({
          name: "gap_human_like",
          weight: 0.2,
          detail: `Minimum gap ${session.minRequestGapMs}ms — consistent with human interaction`,
        });
      }
    }

    // Signal 5: User-Agent rotation
    if (session.uniqueUserAgentCount > THRESHOLDS.maxUniqueUserAgents) {
      signals.push({
        name: "ua_rotation",
        weight: -0.75,
        detail: `${session.uniqueUserAgentCount} different User-Agents from same IP — bot rotating UAs`,
      });
    } else if (session.uniqueUserAgentCount === 1 && session.requestCount > 3) {
      signals.push({
        name: "ua_consistent",
        weight: 0.1,
        detail: "Consistent User-Agent across requests — human-like",
      });
    }

    // Signal 6: Path diversity (scraping pattern)
    if (
      session.uniquePathCount > THRESHOLDS.pathDiversitySuspicious &&
      session.requestsLast10Min > 20
    ) {
      signals.push({
        name: "scraping_pattern",
        weight: -0.6,
        detail: `${session.uniquePathCount} unique paths with high velocity — scraping pattern`,
      });
    }

    // Signal 7: Direct API hits without context
    if (
      (session.directApiHitCount || 0) >= THRESHOLDS.directApiHitsSuspicious
    ) {
      signals.push({
        name: "direct_api_hits",
        weight: -0.5,
        detail: `${session.directApiHitCount} direct API calls with no Referer — not from browser navigation`,
      });
    }

    // Signal 8: No referer pattern (persistent)
    const noRefererRatio =
      session.requestCount > 1
        ? (session.noRefererCount || 0) / session.requestCount
        : 0;
    if (noRefererRatio > 0.8 && session.requestCount > 5) {
      signals.push({
        name: "persistent_no_referer",
        weight: -0.3,
        detail: `${Math.round(
          noRefererRatio * 100
        )}% of requests have no Referer — bot pattern`,
      });
    }

    // Signal 9: First request (insufficient data)
    if (session.requestCount <= 1) {
      signals.push({
        name: "first_request",
        weight: 0.0,
        detail: "First request from this IP — insufficient behavioral data",
      });
    }

    // ── Score computation ───────────────────────────────────────────────────
    const botSignals = signals.filter((s) => s.weight < 0);
    const humanSignals = signals.filter((s) => s.weight > 0);

    const totalBotWeight = botSignals.reduce(
      (sum, s) => sum + Math.abs(s.weight),
      0
    );
    const totalHumanWeight = humanSignals.reduce((sum, s) => sum + s.weight, 0);
    const totalWeight = totalBotWeight + totalHumanWeight;

    const rawBotScore = totalWeight > 0 ? totalBotWeight / totalWeight : 0.5;
    const maxSingleBotSignal =
      botSignals.length > 0
        ? Math.max(...botSignals.map((s) => Math.abs(s.weight)))
        : 0;

    const botScore = Math.min(
      1,
      rawBotScore * 0.55 + maxSingleBotSignal * 0.45
    );

    let classification: Classification;
    let confidence: number;

    if (botScore >= 0.6) {
      classification = "bot";
      confidence = Math.min(0.99, botScore);
    } else if (botScore <= 0.25) {
      classification = "human";
      confidence = Math.min(0.99, 1 - botScore);
    } else {
      classification = "unknown";
      confidence = 0.5;
    }

    // Store classification back on session
    session.behaviorClassification = classification;
    session.behaviorConfidence = confidence;

    return {
      classification,
      confidence,
      botScore,
      signals,
      sessionStats: {
        requestCount: session.requestCount,
        requestsLastMinute: session.requestsLastMinute,
        minRequestGapMs: session.minRequestGapMs,
        avgRequestGapMs: session.avgRequestGapMs,
        uniquePathCount: session.uniquePathCount,
        uniqueUserAgentCount: session.uniqueUserAgentCount,
        hitHoneypot: session.hitHoneypot,
        machineSpeedSustained,
      },
    };
  } catch (err) {
    console.error("[Behavior] Analysis error (non-fatal):", err);
    return unknownResult;
  }
}
