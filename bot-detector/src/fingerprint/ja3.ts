/**
 * JA3 Fingerprint Calculator
 *
 * JA3 was introduced by Salesforce in 2017. It creates an MD5 hash of
 * specific TLS ClientHello fields to fingerprint TLS clients.
 *
 * ⚠️  ACCURACY CAVEAT (baked in per requirement):
 * JA3 is considered LARGELY DEPRECATED as a strong standalone signal as of 2024.
 * Reasons:
 *   1. The same TLS library version always produces the same JA3 hash — it's
 *      stable per library, not per user. Many legitimate users share one hash.
 *   2. Trivially SPOOFABLE: tools like curl-impersonate, uTLS, and tls-client
 *      can mimic any browser's JA3 hash with a single flag.
 *   3. Browser updates change the hash, causing false positives until the DB
 *      is updated.
 *
 * JA3 is kept here because:
 *   - Broad existing reference databases (fps.sh, etc.)
 *   - Useful in combination with JA4 and behavioral signals
 *   - The NEXT LAYER (behavioral analysis) should compensate for JA3's
 *     weakness — see middleware/fingerprintMiddleware.ts for the plug-in point.
 *
 * JA3 String Format:
 *   TLSVersion,Ciphers,Extensions,EllipticCurves,EllipticCurvePointFormats
 *   Each field is a hyphen-separated list of decimal values.
 *   GREASE values are excluded.
 *   Final hash: MD5 of that string.
 */

import { createHash } from "crypto";
import { ParsedClientHello } from "./tlsParser";

export interface JA3Result {
  /** The raw JA3 string before hashing — useful for debugging */
  rawString: string;
  /** The final 32-character MD5 hash */
  hash: string;
}

/**
 * Computes the JA3 fingerprint from a parsed ClientHello.
 *
 * Uses the HANDSHAKE version (not record version) per the JA3 spec.
 * TLS 1.3 clients still send 0x0303 in the ClientHello version field
 * and signal TLS 1.3 support via the supported_versions extension.
 * The JA3 spec uses the ClientHello version (0x0303), NOT the extension.
 */
export function computeJA3(hello: ParsedClientHello): JA3Result {
  const version = hello.handshakeVersion;
  const ciphers = hello.cipherSuites.join("-");
  const extensions = hello.extensionTypes.join("-");
  const curves = hello.supportedGroups.join("-");
  const pointFormats = hello.ecPointFormats.join("-");

  // JA3 format: SSLVersion,Ciphers,Extensions,EllipticCurves,EllipticCurvePointFormats
  const rawString = `${version},${ciphers},${extensions},${curves},${pointFormats}`;

  const hash = createHash("md5").update(rawString).digest("hex");

  return { rawString, hash };
}
