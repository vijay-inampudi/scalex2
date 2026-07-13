/**
 * JA4 Fingerprint Calculator
 *
 * JA4 was introduced by FoxIO in 2023 as a significant improvement over JA3.
 * Reference spec: https://github.com/FoxIO-LLC/ja4
 *
 * ⚠️  ACCURACY CAVEAT (baked in per requirement):
 * JA4 is a STRONGER signal than JA3 but still spoofable by sophisticated tools:
 *   - curl-impersonate: can mimic browser JA4 fingerprints
 *   - uTLS (Go): full TLS stack with configurable fingerprinting
 *   - tls-client: Node/Python library for mimicking browser TLS stacks
 * JA4 is significantly harder to spoof than JA3 because:
 *   1. It uses sorted cipher/extension lists (order-independent)
 *   2. It captures more fields (ALPN, cipher count, extension count)
 *   3. SHA-256 truncated hashes are harder to reverse-engineer
 * This is ONE SIGNAL — the behavioral layer (Layer 2) should plug in at
 * middleware/fingerprintMiddleware.ts to combine with timing, scroll, and
 * mouse pattern signals for higher confidence.
 *
 * ─── JA4 Structure ───────────────────────────────────────────────────────────
 *
 * JA4 = {a}_{b}_{c}
 *
 * Part (a) — 10-character human-readable prefix:
 *   [0]   Protocol:  't' = TLS, 'd' = DTLS, 'q' = QUIC
 *   [1-2] TLS version: "13" (1.3), "12" (1.2), "11" (1.1), "10" (1.0), "s3" (SSL3)
 *   [3]   SNI flag:  'd' = domain (SNI present), 'i' = IP/no SNI
 *   [4-5] Cipher count (2 digits, capped at 99)
 *   [6-7] Extension count (2 digits, capped at 99)
 *   [8-9] ALPN first protocol (first 2 chars of first ALPN value, or "00")
 *
 * Part (b) — first 12 chars of SHA-256 of sorted cipher suites (GREASE excluded)
 *
 * Part (c) — first 12 chars of SHA-256 of sorted extension types + signature algs
 *   Format: sorted_extensions,sorted_sig_algs (joined with comma between groups)
 *
 * Example: t13d1516h2_8daaf6152771_b0da82dd1658  (Chrome 124)
 *
 * ─── JA4_r (raw/original-order variants) ────────────────────────────────────
 * JA4_r  = same structure but uses original order (not sorted) in parts b and c
 * JA4_ro = original order for both parts, also exposes original extension order
 * These are for logging/debugging only — use JA4 hash for classification.
 */

import { createHash } from "crypto";
import { ParsedClientHello, isGrease } from "./tlsParser";

export interface JA4Result {
  /** Full JA4 fingerprint: prefix_cipherHash_extensionHash */
  fingerprint: string;
  /** Human-readable 10-char prefix (part a) */
  prefix: string;
  /** First 12 chars of SHA256(sorted ciphers) */
  cipherHash: string;
  /** First 12 chars of SHA256(sorted extensions + sorted sig algs) */
  extensionHash: string;
  /** JA4_r: same structure with ORIGINAL order (not sorted) — for logging */
  raw: string;
  /** JA4_ro: both parts use original order — for deep debugging */
  rawOriginal: string;
}

// ─── TLS Version Mapping ──────────────────────────────────────────────────────

/**
 * Maps the TLS version from the ClientHello to JA4's 2-char version code.
 *
 * IMPORTANT: TLS 1.3 clients send 0x0303 in the ClientHello version field
 * (for backward compatibility) and advertise TLS 1.3 via the
 * supported_versions extension (0x002b). JA4 spec says to use the
 * supported_versions extension value if present.
 *
 * We detect TLS 1.3 by checking if extension 0x002b is in the extension list
 * AND by checking the handshake version alongside extension presence.
 */
function getTLSVersion(hello: ParsedClientHello): string {
  // Check if supported_versions extension (0x002b) is present
  // If it is, the client is TLS 1.3+ capable; JA4 spec: use "13"
  const hasSupportedVersions = hello.extensionTypes.includes(0x002b);
  if (hasSupportedVersions) return "13";

  // Fall back to the handshake version field
  switch (hello.handshakeVersion) {
    case 0x0304:
      return "13";
    case 0x0303:
      return "12";
    case 0x0302:
      return "11";
    case 0x0301:
      return "10";
    case 0x0300:
      return "s3";
    default:
      return "00"; // Unknown
  }
}

// ─── ALPN First Value ─────────────────────────────────────────────────────────

/**
 * Returns the first 2 characters of the first ALPN protocol, or "00".
 * "h2" → "h2", "http/1.1" → "ht", "spdy/3.1" → "sp"
 */
function getALPNCode(alpnProtocols: string[]): string {
  if (alpnProtocols.length === 0) return "00";
  const first = alpnProtocols[0];
  if (first.length === 0) return "00";
  if (first.length === 1) return first.padEnd(2, "0");
  return first.slice(0, 2);
}

// ─── Hash Helper ─────────────────────────────────────────────────────────────

function sha256Truncated(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}

// ─── JA4 Computation ─────────────────────────────────────────────────────────

/**
 * Computes the JA4 fingerprint and its raw/debug variants.
 *
 * @param hello - Parsed ClientHello from tlsParser
 * @param protocol - 't' for TLS (default), 'd' for DTLS, 'q' for QUIC
 */
export function computeJA4(
  hello: ParsedClientHello,
  protocol: "t" | "d" | "q" = "t"
): JA4Result {
  // ── Part (a): Human-readable prefix ────────────────────────────────────────

  const tlsVersion = getTLSVersion(hello);
  const sniFlag = hello.sniPresent ? "d" : "i";

  // Cipher count: original list (GREASE already excluded by parser), capped at 99
  const cipherCount = Math.min(hello.cipherSuites.length, 99)
    .toString()
    .padStart(2, "0");

  // Extension count: GREASE already excluded, capped at 99
  const extensionCount = Math.min(hello.extensionTypes.length, 99)
    .toString()
    .padStart(2, "0");

  const alpnCode = getALPNCode(hello.alpnProtocols);

  const prefix = `${protocol}${tlsVersion}${sniFlag}${cipherCount}${extensionCount}${alpnCode}`;

  // ── Part (b): Cipher hash ───────────────────────────────────────────────────
  // JA4 spec: sort the cipher suites numerically, join with commas, SHA256, take 12 chars
  // GREASE already excluded by parser.
  // Note: TLS_EMPTY_RENEGOTIATION_INFO_SCSV (0x00ff) is also excluded per spec.
  const ciphersFiltered = hello.cipherSuites.filter((c) => c !== 0x00ff);

  const ciphersSorted = [...ciphersFiltered].sort((a, b) => a - b);
  const ciphersOriginal = [...ciphersFiltered]; // original order for JA4_r

  const cipherHashSorted = sha256Truncated(ciphersSorted.join(","));
  const cipherHashOriginal = sha256Truncated(ciphersOriginal.join(","));

  // ── Part (c): Extension + signature algorithm hash ─────────────────────────
  // JA4 spec: sort extension types, join with commas, then append a comma and
  // the sorted signature algorithm values.
  // SNI extension (0x0000) and ALPN extension (0x0010) are EXCLUDED from part (c)
  // per the JA4 spec (they're already captured in part (a)).
  const extForHash = hello.extensionTypes.filter(
    (e) => e !== 0x0000 && e !== 0x0010
  );

  const extSorted = [...extForHash].sort((a, b) => a - b);
  const extOriginal = [...extForHash]; // original order for JA4_r

  const sigAlgsSorted = [...hello.signatureAlgorithms].sort((a, b) => a - b);
  const sigAlgsOriginal = [...hello.signatureAlgorithms];

  // Part (c) string: "sorted_exts_joined,sorted_sigalgs_joined"
  const extHashStrSorted = `${extSorted.join(",")}_${sigAlgsSorted.join(",")}`;
  const extHashStrOriginal = `${extOriginal.join(",")}_${sigAlgsOriginal.join(
    ","
  )}`;

  const extensionHashSorted = sha256Truncated(extHashStrSorted);
  const extensionHashOriginal = sha256Truncated(extHashStrOriginal);

  // ── Assemble ──────────────────────────────────────────────────────────────

  const fingerprint = `${prefix}_${cipherHashSorted}_${extensionHashSorted}`;

  // JA4_r: sorted extensions/sigalgs but original cipher order
  const raw = `${prefix}_${cipherHashOriginal}_${extensionHashSorted}`;

  // JA4_ro: completely original order for both
  const rawOriginal = `${prefix}_${cipherHashOriginal}_${extensionHashOriginal}`;

  return {
    fingerprint,
    prefix,
    cipherHash: cipherHashSorted,
    extensionHash: extensionHashSorted,
    raw,
    rawOriginal,
  };
}
