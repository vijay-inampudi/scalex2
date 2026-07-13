/**
 * Fingerprint Engine
 *
 * Combines the TLS parser, JA3 calculator, and JA4 calculator into a single
 * entry point. This module is what the middleware calls.
 *
 * Also handles the per-connection caching logic: TLS connections can carry
 * multiple HTTP requests (keep-alive / HTTP2 multiplexing). We compute
 * fingerprints ONCE per socket and cache the result on the socket object
 * itself so subsequent requests on the same connection are O(1).
 */

import * as net from "net";
import { parseClientHello, ParsedClientHello } from "./tlsParser";
import { computeJA3, JA3Result } from "./ja3";
import { computeJA4, JA4Result } from "./ja4";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface FingerprintResult {
  ja3: JA3Result;
  ja4: JA4Result;
  parsedHello: ParsedClientHello;
  computedAt: Date;
  /** True if fingerprint came from cache (same socket, 2nd+ request) */
  fromCache: boolean;
}

// We attach the computed fingerprint directly to the socket object.
// This survives across multiple HTTP requests on the same TLS connection.
const SOCKET_FINGERPRINT_KEY = Symbol("tlsFingerprint");

export interface SocketWithFingerprint extends net.Socket {
  [SOCKET_FINGERPRINT_KEY]?: FingerprintResult;
}

// ─── Socket-Level Capture Hook ────────────────────────────────────────────────

/**
 * Attaches a one-time 'data' listener to the raw socket to capture the
 * ClientHello packet BEFORE the TLS handshake starts.
 *
 * This must be called at the 'secureConnection' event of a tls.Server,
 * or via the 'connection' event on the underlying net.Server.
 *
 * The captured fingerprint is stored on the socket and retrieved later
 * by the Express middleware when the request object is available.
 *
 * IMPORTANT: We use 'once' not 'on' — we only need the first packet (the
 * ClientHello). Listening to all data would interfere with TLS operation.
 *
 * For HTTP/2 multiplexing: all streams share one TLS connection/socket,
 * so they all share one fingerprint. This is correct behavior — the TLS
 * fingerprint is a property of the client, not the individual request.
 */
export function attachFingerprintCapture(socket: SocketWithFingerprint): void {
  // Check if already fingerprinted (shouldn't happen, but guard against it)
  if (socket[SOCKET_FINGERPRINT_KEY]) return;

  socket.once("data", (chunk: Buffer) => {
    try {
      const parsed = parseClientHello(chunk);

      if (!parsed) {
        // Not a TLS ClientHello — could be plain HTTP, health check, etc.
        // This is normal; just leave the fingerprint undefined.
        return;
      }

      const ja3 = computeJA3(parsed);
      const ja4 = computeJA4(parsed);

      const result: FingerprintResult = {
        ja3,
        ja4,
        parsedHello: parsed,
        computedAt: new Date(),
        fromCache: false,
      };

      socket[SOCKET_FINGERPRINT_KEY] = result;
    } catch {
      // Never crash the server due to fingerprinting failure
      // The middleware will handle undefined fingerprint gracefully
    }
  });
}

/**
 * Retrieves the cached fingerprint from a socket.
 * Returns null if the socket hasn't been fingerprinted yet or if the
 * connection is not TLS / ClientHello was not captured.
 */
export function getSocketFingerprint(
  socket: SocketWithFingerprint
): FingerprintResult | null {
  const cached = socket[SOCKET_FINGERPRINT_KEY];
  if (!cached) return null;

  // Mark as from-cache for the 2nd+ request on this connection
  return { ...cached, fromCache: true };
}

/**
 * Manually computes a fingerprint from a raw ClientHello buffer.
 * Used in tests and for manual/debug invocations.
 */
export function computeFingerprint(
  rawClientHello: Buffer
): FingerprintResult | null {
  const parsed = parseClientHello(rawClientHello);
  if (!parsed) return null;

  const ja3 = computeJA3(parsed);
  const ja4 = computeJA4(parsed);

  return {
    ja3,
    ja4,
    parsedHello: parsed,
    computedAt: new Date(),
    fromCache: false,
  };
}
