/**
 * TLS ClientHello Parser
 *
 * This module reads the raw TLS ClientHello packet from the network socket
 * BEFORE the TLS handshake completes. This is the fundamental requirement
 * for JA3/JA4 fingerprinting: we need the unencrypted ClientHello message
 * which contains the client's TLS capabilities.
 *
 * ARCHITECTURAL NOTE:
 * This works because Node.js terminates TLS directly (https.createServer /
 * tls.createServer). If you ever put Nginx, Cloudflare, or a load balancer
 * in FRONT of Node that handles TLS, this parser will receive already-decrypted
 * HTTP and will never see a ClientHello. In that case, switch to the header-
 * extraction approach (e.g., Cloudflare's cf-ja3-hash / cf-ja4 headers).
 *
 * TLS ClientHello Structure (RFC 5246 / RFC 8446):
 *   - Record layer header (5 bytes): content type, version, length
 *   - Handshake header (4 bytes): type, length (3 bytes)
 *   - ClientHello body: version, random (32), session ID, cipher suites,
 *     compression methods, extensions
 */

// ─── GREASE Values ────────────────────────────────────────────────────────────
// GREASE (Generate Random Extensions And Sustain Extensibility, RFC 8701)
// values are intentionally invalid TLS values inserted by Chrome to ensure
// servers don't fail on unknown values. They MUST be filtered out of JA3/JA4.
const GREASE_VALUES = new Set([
  0x0a0a, 0x1a1a, 0x2a2a, 0x3a3a, 0x4a4a, 0x5a5a, 0x6a6a, 0x7a7a, 0x8a8a,
  0x9a9a, 0xaaaa, 0xbaba, 0xcaca, 0xdada, 0xeaea, 0xfafa,
]);

export function isGrease(value: number): boolean {
  return GREASE_VALUES.has(value);
}

// ─── Parsed ClientHello ───────────────────────────────────────────────────────

export interface ParsedClientHello {
  /** TLS record version (e.g. 0x0303 = TLS 1.2) */
  recordVersion: number;
  /** Handshake ClientHello version (the version field IN the hello, not the record) */
  handshakeVersion: number;
  /** Cipher suites in the order the client listed them, GREASE excluded */
  cipherSuites: number[];
  /** Extension type IDs in order, GREASE excluded */
  extensionTypes: number[];
  /** Supported groups / elliptic curves (from extension 0x000a), GREASE excluded */
  supportedGroups: number[];
  /** EC point formats (from extension 0x000b) */
  ecPointFormats: number[];
  /** ALPN protocols (from extension 0x0010), e.g. ["h2", "http/1.1"] */
  alpnProtocols: string[];
  /** SNI hostname if present (from extension 0x0000) */
  sniHostname: string | null;
  /** Whether SNI extension was present at all */
  sniPresent: boolean;
  /** Signature algorithms (from extension 0x000d), GREASE excluded */
  signatureAlgorithms: number[];
  /** Raw bytes of the full ClientHello for debugging */
  rawBytes?: Buffer;
}

// ─── Parser ───────────────────────────────────────────────────────────────────

/**
 * Parses a raw TLS ClientHello packet from a Buffer.
 * Returns null if the buffer is not a valid/complete ClientHello.
 *
 * Handles:
 *  - TLS 1.0 / 1.2 / 1.3 ClientHellos
 *  - GREASE filtering (RFC 8701)
 *  - Partial/malformed packets (returns null, never throws)
 */
export function parseClientHello(data: Buffer): ParsedClientHello | null {
  try {
    if (data.length < 5) return null;

    // ── Record Layer Header ──────────────────────────────────────────────────
    // Byte 0: Content Type. 0x16 = Handshake
    const contentType = data.readUInt8(0);
    if (contentType !== 0x16) return null; // Not a TLS handshake record

    // Bytes 1-2: Record version (legacy, often 0x0301 even for TLS 1.3)
    const recordVersion = data.readUInt16BE(1);

    // Bytes 3-4: Record length
    const recordLength = data.readUInt16BE(3);
    if (data.length < 5 + recordLength) return null; // Incomplete packet

    // ── Handshake Header ─────────────────────────────────────────────────────
    // Byte 5: Handshake type. 0x01 = ClientHello
    if (data.readUInt8(5) !== 0x01) return null;

    // Bytes 6-8: Handshake message length (3-byte big-endian)
    const handshakeLength =
      (data.readUInt8(6) << 16) | (data.readUInt8(7) << 8) | data.readUInt8(8);

    if (data.length < 9 + handshakeLength) return null; // Incomplete

    let offset = 9;

    // ── ClientHello Body ─────────────────────────────────────────────────────

    // Bytes 9-10: Client version (0x0303 = TLS 1.2, 0x0304 would indicate 1.3
    // but TLS 1.3 still uses 0x0303 here and signals via supported_versions ext)
    const handshakeVersion = data.readUInt16BE(offset);
    offset += 2;

    // Bytes 11-42: Random (32 bytes) — skip
    offset += 32;

    // Session ID
    if (offset >= data.length) return null;
    const sessionIdLength = data.readUInt8(offset);
    offset += 1 + sessionIdLength;

    // ── Cipher Suites ────────────────────────────────────────────────────────
    if (offset + 2 > data.length) return null;
    const cipherSuitesLength = data.readUInt16BE(offset);
    offset += 2;

    const cipherSuites: number[] = [];
    for (let i = 0; i < cipherSuitesLength; i += 2) {
      if (offset + 2 > data.length) return null;
      const suite = data.readUInt16BE(offset);
      offset += 2;
      if (!isGrease(suite)) {
        cipherSuites.push(suite);
      }
    }

    // Compression methods — skip
    if (offset >= data.length) return null;
    const compressionLength = data.readUInt8(offset);
    offset += 1 + compressionLength;

    // ── Extensions ───────────────────────────────────────────────────────────
    const extensionTypes: number[] = [];
    const supportedGroups: number[] = [];
    const ecPointFormats: number[] = [];
    const alpnProtocols: string[] = [];
    const signatureAlgorithms: number[] = [];
    let sniHostname: string | null = null;
    let sniPresent = false;

    if (offset + 2 > data.length) {
      // No extensions section — still valid (older clients)
      return {
        recordVersion,
        handshakeVersion,
        cipherSuites,
        extensionTypes,
        supportedGroups,
        ecPointFormats,
        alpnProtocols,
        sniHostname,
        sniPresent,
        signatureAlgorithms,
      };
    }

    const extensionsLength = data.readUInt16BE(offset);
    offset += 2;
    const extensionsEnd = offset + extensionsLength;

    while (offset + 4 <= extensionsEnd && offset + 4 <= data.length) {
      const extType = data.readUInt16BE(offset);
      offset += 2;
      const extLength = data.readUInt16BE(offset);
      offset += 2;

      if (offset + extLength > data.length) break; // Malformed extension

      const extData = data.slice(offset, offset + extLength);
      offset += extLength;

      if (isGrease(extType)) continue; // Skip GREASE extensions

      extensionTypes.push(extType);

      switch (extType) {
        case 0x0000: // server_name (SNI)
          sniPresent = true;
          sniHostname = parseSNI(extData);
          break;

        case 0x000a: // supported_groups (elliptic curves)
          parseUInt16List(extData, 2, supportedGroups, true); // skip 2-byte list length
          break;

        case 0x000b: // ec_point_formats
          parseUInt8List(extData, 1, ecPointFormats); // skip 1-byte list length
          break;

        case 0x0010: // application_layer_protocol_negotiation (ALPN)
          parseALPN(extData, alpnProtocols);
          break;

        case 0x000d: // signature_algorithms
          parseUInt16List(extData, 2, signatureAlgorithms, true); // skip 2-byte length
          break;
      }
    }

    return {
      recordVersion,
      handshakeVersion,
      cipherSuites,
      extensionTypes,
      supportedGroups,
      ecPointFormats,
      alpnProtocols,
      sniHostname,
      sniPresent,
      signatureAlgorithms,
    };
  } catch {
    // Any parsing error = not a valid/complete ClientHello
    // This is expected for non-TLS connections (plain HTTP, health checks, etc.)
    return null;
  }
}

// ─── Extension Parsers ────────────────────────────────────────────────────────

function parseSNI(data: Buffer): string | null {
  try {
    if (data.length < 5) return null;
    // SNI extension: 2-byte list length, then entries
    // Each entry: 1-byte type (0=host_name), 2-byte length, hostname bytes
    let offset = 2; // skip list length
    const nameType = data.readUInt8(offset);
    offset += 1;
    if (nameType !== 0) return null; // Only host_name type is defined
    const nameLength = data.readUInt16BE(offset);
    offset += 2;
    return data.slice(offset, offset + nameLength).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Reads a list of 2-byte values from extension data.
 * @param skipBytes - how many bytes to skip before the list (e.g. 2 for a length prefix)
 */
function parseUInt16List(
  data: Buffer,
  skipBytes: number,
  out: number[],
  filterGrease: boolean
): void {
  let offset = skipBytes;
  while (offset + 2 <= data.length) {
    const value = data.readUInt16BE(offset);
    offset += 2;
    if (!filterGrease || !isGrease(value)) {
      out.push(value);
    }
  }
}

function parseUInt8List(data: Buffer, skipBytes: number, out: number[]): void {
  for (let i = skipBytes; i < data.length; i++) {
    out.push(data.readUInt8(i));
  }
}

function parseALPN(data: Buffer, out: string[]): void {
  try {
    if (data.length < 2) return;
    let offset = 2; // skip ALPN extension list length
    while (offset < data.length) {
      const protoLength = data.readUInt8(offset);
      offset += 1;
      if (offset + protoLength > data.length) break;
      out.push(data.slice(offset, offset + protoLength).toString("utf8"));
      offset += protoLength;
    }
  } catch {
    // Malformed ALPN — leave out empty
  }
}
