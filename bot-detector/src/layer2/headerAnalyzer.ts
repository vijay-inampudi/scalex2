/**
 * HTTP Header Consistency Analyzer — Layer 2a
 *
 * Analyzes the HTTP headers of a request to detect inconsistencies that
 * reveal automated clients. This is purely synchronous — no DB calls,
 * runs in <0.1ms per request.
 *
 * ─── Why headers reveal bots ─────────────────────────────────────────────────
 *
 * Real browsers send headers in a specific, consistent way. Bots that fake
 * TLS fingerprints (Layer 1) often forget that the HTTP layer is equally
 * fingerprint-able:
 *
 *  - Bots using axios/fetch often send minimal headers (no Accept-Language,
 *    no sec-fetch-*, no sec-ch-ua)
 *  - Bots that DO set headers often get the values wrong (wrong Accept-Encoding
 *    order, Accept-Language with wrong locale format)
 *  - Bots that set sec-ch-ua often don't make it match their User-Agent
 *  - Headless Chrome (Playwright/Puppeteer) sends slightly different default
 *    headers than real Chrome (missing some, wrong order)
 *
 * ─── Signal list ─────────────────────────────────────────────────────────────
 *
 *  1. User-Agent presence and validity
 *  2. Accept header presence and browser-realistic value
 *  3. Accept-Language presence and valid locale format
 *  4. Accept-Encoding presence and correct browser-canonical ordering
 *  5. sec-ch-ua presence (Chrome 90+ always sends this on HTTPS)
 *  6. sec-ch-ua ↔ User-Agent consistency (brand must match)
 *  7. sec-fetch-site / sec-fetch-mode / sec-fetch-dest presence and consistency
 *  8. Connection header value (bots often keep default "keep-alive" or omit it)
 *  9. HTTP/2 pseudo-header order (only available if captured separately)
 * 10. Missing headers that real browsers always send
 *
 * ─── Scoring ─────────────────────────────────────────────────────────────────
 *
 * Each check contributes a positive (human signal) or negative (bot signal)
 * weight. Final score normalized to 0–1 confidence with a classification.
 *
 * Thresholds (tunable):
 *   botScore >= 0.65  → classification: 'bot',     confidence: botScore
 *   botScore <= 0.25  → classification: 'human',   confidence: 1 - botScore
 *   otherwise         → classification: 'unknown', confidence: 0.5
 */

import { IncomingHttpHeaders } from "http";
import { Classification } from "../db/schemas";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface HeaderSignal {
  name: string;
  /** positive = human evidence, negative = bot evidence */
  weight: number;
  /** what the check found */
  detail: string;
}

export interface HeaderAnalysisResult {
  classification: Classification;
  confidence: number;
  /** 0–1: raw bot score before thresholding */
  botScore: number;
  signals: HeaderSignal[];
  /** Quick summary flags for logging */
  flags: {
    missingUserAgent: boolean;
    missingAcceptLanguage: boolean;
    missingSecFetch: boolean;
    secChuaMismatch: boolean;
    suspiciousAcceptEncoding: boolean;
    botLikeUserAgent: boolean;
    headlessBrowserSignals: boolean;
  };
}

// ─── Known Bot User-Agent Fragments ──────────────────────────────────────────

const BOT_UA_PATTERNS = [
  /python-requests/i,
  /python-httpx/i,
  /go-http-client/i,
  /java\/\d/i,
  /curl\//i,
  /wget\//i,
  /scrapy/i,
  /axios\//i,
  /node-fetch/i,
  /undici/i,
  /aiohttp/i,
  /libwww-perl/i,
  /okhttp/i,
  /apache-httpclient/i,
  /bot\b/i,
  /crawler/i,
  /spider/i,
  /scraper/i,
];

// Known legitimate crawlers (Google, Bing, etc.) — don't penalize these,
// they're not malicious even though they're bots
const LEGITIMATE_CRAWLER_PATTERNS = [
  /googlebot/i,
  /bingbot/i,
  /slurp/i, // Yahoo
  /duckduckbot/i,
  /baiduspider/i,
  /yandexbot/i,
  /facebookexternalhit/i,
  /twitterbot/i,
  /linkedinbot/i,
];

// ─── Browser Accept-Encoding canonical values ─────────────────────────────────

// Chrome 90+ sends these in exactly this order
const CHROME_ACCEPT_ENCODING = "gzip, deflate, br, zstd";
const CHROME_ACCEPT_ENCODING_LEGACY = "gzip, deflate, br"; // pre-zstd
// Firefox
const FIREFOX_ACCEPT_ENCODING = "gzip, deflate, br, zstd";
// Safari
const SAFARI_ACCEPT_ENCODING = "gzip, deflate, br";

const BROWSER_ACCEPT_ENCODINGS = new Set([
  CHROME_ACCEPT_ENCODING,
  CHROME_ACCEPT_ENCODING_LEGACY,
  FIREFOX_ACCEPT_ENCODING,
  SAFARI_ACCEPT_ENCODING,
]);

// ─── Headless browser signals ─────────────────────────────────────────────────

// Playwright/Puppeteer with default settings often expose these
const HEADLESS_UA_FRAGMENTS = [
  /headlesschrome/i,
  /headless/i,
  /phantom/i,
  /selenium/i,
];

// ─── Main Analysis Function ───────────────────────────────────────────────────

/**
 * Analyzes request headers for bot signals.
 * Purely synchronous — call it freely, no async needed.
 *
 * @param headers - Express req.headers (IncomingHttpHeaders)
 * @param method  - HTTP method (GET, POST, etc.)
 * @param path    - Request path (used for sec-fetch-* consistency checks)
 */
export function analyzeHeaders(
  headers: IncomingHttpHeaders,
  method: string,
  path: string
): HeaderAnalysisResult {
  const signals: HeaderSignal[] = [];

  // ── 1. User-Agent ──────────────────────────────────────────────────────────
  const ua = headers["user-agent"];
  let missingUserAgent = false;
  let botLikeUserAgent = false;
  let headlessBrowserSignals = false;

  if (!ua) {
    signals.push({
      name: "user_agent_absent",
      weight: -0.8,
      detail: "No User-Agent header — real browsers always send this",
    });
    missingUserAgent = true;
  } else {
    // Check for known bot UA strings
    const isBotUA = BOT_UA_PATTERNS.some((p) => p.test(ua));
    const isLegitCrawler = LEGITIMATE_CRAWLER_PATTERNS.some((p) => p.test(ua));
    const isHeadless = HEADLESS_UA_FRAGMENTS.some((p) => p.test(ua));

    if (isLegitCrawler) {
      signals.push({
        name: "legitimate_crawler_ua",
        weight: 0.0,
        detail: `Legitimate crawler identified: ${ua.slice(0, 60)}`,
      });
    } else if (isHeadless) {
      signals.push({
        name: "headless_browser_ua",
        weight: -0.9,
        detail: `Headless browser UA detected: ${ua.slice(0, 60)}`,
      });
      headlessBrowserSignals = true;
      botLikeUserAgent = true;
    } else if (isBotUA) {
      signals.push({
        name: "known_bot_ua",
        weight: -0.85,
        detail: `Known bot/library UA pattern: ${ua.slice(0, 60)}`,
      });
      botLikeUserAgent = true;
    } else if (ua.length < 20) {
      signals.push({
        name: "suspiciously_short_ua",
        weight: -0.4,
        detail: `UA is unusually short (${ua.length} chars): ${ua}`,
      });
      botLikeUserAgent = true;
    } else {
      signals.push({
        name: "ua_looks_legitimate",
        weight: 0.15,
        detail: `UA appears browser-like: ${ua.slice(0, 60)}`,
      });
    }
  }

  // ── 2. Accept header ───────────────────────────────────────────────────────
  const accept = headers["accept"];
  if (!accept) {
    signals.push({
      name: "accept_absent",
      weight: -0.3,
      detail: "No Accept header — browsers always include this",
    });
  } else if (accept === "*/*") {
    // */* is valid for API calls but suspicious for page loads
    signals.push({
      name: "accept_wildcard",
      weight: -0.15,
      detail: "Accept: */* — typical of HTTP libraries, not browsers",
    });
  } else if (accept.includes("text/html")) {
    signals.push({
      name: "accept_html",
      weight: 0.2,
      detail: "Accept includes text/html — browser-like",
    });
  }

  // ── 3. Accept-Language ────────────────────────────────────────────────────
  const acceptLang = headers["accept-language"];
  let missingAcceptLanguage = false;

  if (!acceptLang) {
    signals.push({
      name: "accept_language_absent",
      weight: -0.45,
      detail:
        "No Accept-Language — real browsers always send this (reflects OS language)",
    });
    missingAcceptLanguage = true;
  } else {
    // Valid locale format: e.g. "en-US,en;q=0.9" or "en-GB,en;q=0.8,de;q=0.5"
    const validLocalePattern =
      /^[a-z]{2,3}(-[A-Z]{2,3})?(;q=[\d.]+)?(,[a-z*].*)*/;
    if (validLocalePattern.test(acceptLang)) {
      signals.push({
        name: "accept_language_valid",
        weight: 0.15,
        detail: `Valid Accept-Language format: ${acceptLang.slice(0, 40)}`,
      });
    } else {
      signals.push({
        name: "accept_language_malformed",
        weight: -0.2,
        detail: `Malformed Accept-Language: ${acceptLang.slice(0, 40)}`,
      });
    }
  }

  // ── 4. Accept-Encoding ────────────────────────────────────────────────────
  const acceptEncoding = headers["accept-encoding"];
  let suspiciousAcceptEncoding = false;

  if (!acceptEncoding) {
    signals.push({
      name: "accept_encoding_absent",
      weight: -0.3,
      detail: "No Accept-Encoding — real browsers always send this",
    });
    suspiciousAcceptEncoding = true;
  } else if (BROWSER_ACCEPT_ENCODINGS.has(acceptEncoding)) {
    signals.push({
      name: "accept_encoding_canonical",
      weight: 0.2,
      detail: `Canonical browser Accept-Encoding: ${acceptEncoding}`,
    });
  } else if (acceptEncoding === "gzip" || acceptEncoding === "deflate") {
    // HTTP libraries often send simplified values
    signals.push({
      name: "accept_encoding_simplified",
      weight: -0.25,
      detail: `Simplified Accept-Encoding (library pattern): ${acceptEncoding}`,
    });
    suspiciousAcceptEncoding = true;
  } else {
    // Non-standard but not necessarily wrong
    signals.push({
      name: "accept_encoding_nonstandard",
      weight: -0.1,
      detail: `Non-canonical Accept-Encoding: ${acceptEncoding}`,
    });
  }

  // ── 5. sec-ch-ua (Chrome Client Hints) ────────────────────────────────────
  // Chrome 90+ on HTTPS ALWAYS sends sec-ch-ua for every request.
  // If the User-Agent claims to be Chrome 90+ but sec-ch-ua is absent, it's a bot.
  const secChuaHeader = headers["sec-ch-ua"];
  const secChuaMobile = headers["sec-ch-ua-mobile"];
  const secChuaPlatform = headers["sec-ch-ua-platform"];
  let secChuaMismatch = false;

  const claimsToBeChrome = ua && /Chrome\/(\d+)/.test(ua);
  const chromeVersion = claimsToBeChrome
    ? parseInt(ua!.match(/Chrome\/(\d+)/)![1], 10)
    : 0;

  if (claimsToBeChrome && chromeVersion >= 90) {
    if (!secChuaHeader) {
      signals.push({
        name: "sec_ch_ua_missing_for_chrome",
        weight: -0.85,
        detail: `UA claims Chrome ${chromeVersion} but sec-ch-ua is absent — headless or spoofed UA`,
      });
      secChuaMismatch = true;
      headlessBrowserSignals = true;
      botLikeUserAgent = true;
    } else {
      // Validate that the brand in sec-ch-ua matches Chrome.
      // IMPORTANT: every browser sends a "Not A Brand" / "Not)A;Brand" decoy entry —
      // do NOT check for that. Only check for actual Chrome-specific brand strings.
      const hasChromeInChua =
        secChuaHeader.includes('"Chromium"') ||
        secChuaHeader.includes('"Google Chrome"');
      if (!hasChromeInChua) {
        signals.push({
          name: "sec_ch_ua_brand_mismatch",
          weight: -0.7,
          detail: `sec-ch-ua brands don't match Chrome UA: ${secChuaHeader.slice(
            0,
            80
          )}`,
        });
        secChuaMismatch = true;
      } else {
        signals.push({
          name: "sec_ch_ua_consistent",
          weight: 0.25,
          detail: "sec-ch-ua present and consistent with User-Agent",
        });

        if (secChuaMobile !== undefined) {
          signals.push({
            name: "sec_ch_ua_mobile_present",
            weight: 0.1,
            detail: `sec-ch-ua-mobile: ${secChuaMobile}`,
          });
        }
        if (secChuaPlatform) {
          signals.push({
            name: "sec_ch_ua_platform_present",
            weight: 0.1,
            detail: `sec-ch-ua-platform: ${secChuaPlatform}`,
          });
        }
      }
    }
  } else if (!claimsToBeChrome && secChuaHeader) {
    // Non-Chrome UA sending sec-ch-ua is slightly suspicious (spoofed UA?)
    signals.push({
      name: "sec_ch_ua_unexpected",
      weight: -0.15,
      detail: "sec-ch-ua present but UA is not Chrome — possible UA spoofing",
    });
  }

  // ── 6. sec-fetch-* headers ─────────────────────────────────────────────────
  // Fetch Metadata headers (RFC 8941) — sent by Chrome 76+, Firefox 90+
  // on all requests. Absent = bot or very old browser.
  const secFetchSite = headers["sec-fetch-site"];
  const secFetchMode = headers["sec-fetch-mode"];
  const secFetchDest = headers["sec-fetch-dest"];
  let missingSecFetch = false;

  const claimsModernBrowser =
    ua &&
    ((claimsToBeChrome && chromeVersion >= 76) ||
      (/Firefox\/(\d+)/.test(ua) &&
        parseInt(ua.match(/Firefox\/(\d+)/)![1], 10) >= 90) ||
      /Safari\//.test(ua));

  if (claimsModernBrowser) {
    if (!secFetchSite && !secFetchMode && !secFetchDest) {
      signals.push({
        name: "sec_fetch_absent",
        weight: -0.55,
        detail:
          "Modern browser UA but no sec-fetch-* headers — Playwright/Puppeteer default or spoofed UA",
      });
      missingSecFetch = true;
      headlessBrowserSignals = true;
    } else if (secFetchSite && secFetchMode && secFetchDest) {
      // All three present — check for internal consistency
      const isValidNavigate =
        secFetchMode === "navigate" &&
        ["document", "iframe", "frame", "embed", "object"].includes(
          secFetchDest ?? ""
        );
      const isValidSameOrigin =
        secFetchSite === "same-origin" ||
        secFetchSite === "same-site" ||
        secFetchSite === "cross-site" ||
        secFetchSite === "none";

      if (isValidSameOrigin) {
        signals.push({
          name: "sec_fetch_consistent",
          weight: 0.25,
          detail: `sec-fetch-* headers present and consistent: site=${secFetchSite}, mode=${secFetchMode}, dest=${secFetchDest}`,
        });
      } else {
        signals.push({
          name: "sec_fetch_inconsistent",
          weight: -0.3,
          detail: `sec-fetch-* values are inconsistent: site=${secFetchSite}, mode=${secFetchMode}, dest=${secFetchDest}`,
        });
      }
    } else {
      // Partial sec-fetch — some missing
      signals.push({
        name: "sec_fetch_partial",
        weight: -0.2,
        detail: `Only some sec-fetch-* headers present: site=${
          secFetchSite ?? "MISSING"
        }, mode=${secFetchMode ?? "MISSING"}, dest=${
          secFetchDest ?? "MISSING"
        }`,
      });
      missingSecFetch = true;
    }
  }

  // ── 7. Referer / Origin consistency ───────────────────────────────────────
  // For non-navigation requests (XHR/fetch), Origin should be present.
  // For navigation requests, Referer should be consistent with the site.
  const referer = headers["referer"];
  const origin = headers["origin"];

  if (secFetchMode === "cors" || secFetchMode === "no-cors") {
    // Cross-origin or same-origin fetch should have Origin
    if (!origin) {
      signals.push({
        name: "origin_missing_for_fetch",
        weight: -0.2,
        detail: `sec-fetch-mode=${secFetchMode} but no Origin header`,
      });
    }
  }

  // ── 8. Connection header ───────────────────────────────────────────────────
  // HTTP/1.1 only — HTTP/2 ignores this header. Bots using HTTP/1.1 libs
  // often send "close" or omit it. Real browsers always send "keep-alive".
  const connection = headers["connection"];
  if (connection === "close") {
    signals.push({
      name: "connection_close",
      weight: -0.2,
      detail: "Connection: close — real browsers default to keep-alive",
    });
  }

  // ── 9. Cache-Control on page loads ────────────────────────────────────────
  // Real browsers send Cache-Control: max-age=0 on manual refreshes,
  // and no-cache for forced reloads. Bots often omit it entirely.
  const cacheControl = headers["cache-control"];
  if (!cacheControl && method === "GET" && secFetchDest === "document") {
    // Page load without Cache-Control — minor signal
    signals.push({
      name: "cache_control_absent_on_page_load",
      weight: -0.1,
      detail: "GET page load without Cache-Control — minor bot signal",
    });
  }

  // ── 10. Header count sanity ───────────────────────────────────────────────
  // Real browser requests have 8–20 headers. Library requests often have 3–5.
  const headerCount = Object.keys(headers).length;
  if (headerCount < 4) {
    signals.push({
      name: "very_few_headers",
      weight: -0.5,
      detail: `Only ${headerCount} headers — real browsers send 8–15+`,
    });
  } else if (headerCount >= 8 && headerCount <= 20) {
    signals.push({
      name: "header_count_normal",
      weight: 0.1,
      detail: `${headerCount} headers — normal browser range`,
    });
  } else if (headerCount > 25) {
    signals.push({
      name: "excessive_headers",
      weight: -0.1,
      detail: `${headerCount} headers — unusually many, possible injection`,
    });
  }

  // ── Compute final score ───────────────────────────────────────────────────

  // Separate positive (human) and negative (bot) signals
  const botSignals = signals.filter((s) => s.weight < 0);
  const humanSignals = signals.filter((s) => s.weight > 0);

  const totalBotWeight = botSignals.reduce(
    (sum, s) => sum + Math.abs(s.weight),
    0
  );
  const totalHumanWeight = humanSignals.reduce((sum, s) => sum + s.weight, 0);
  const totalWeight = totalBotWeight + totalHumanWeight;

  // Raw bot score: proportion of weight that is bot-signaling
  const rawBotScore = totalWeight > 0 ? totalBotWeight / totalWeight : 0.5;

  // Normalize to a 0–1 confidence range
  // A single strong bot signal (weight -0.8) should dominate over many weak human signals
  const maxSingleBotSignal =
    botSignals.length > 0
      ? Math.max(...botSignals.map((s) => Math.abs(s.weight)))
      : 0;

  // Final bot score: blend raw proportion with max single signal
  const botScore = Math.min(1, rawBotScore * 0.6 + maxSingleBotSignal * 0.4);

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

  return {
    classification,
    confidence,
    botScore,
    signals,
    flags: {
      missingUserAgent,
      missingAcceptLanguage,
      missingSecFetch,
      secChuaMismatch,
      suspiciousAcceptEncoding,
      botLikeUserAgent,
      headlessBrowserSignals,
    },
  };
}
