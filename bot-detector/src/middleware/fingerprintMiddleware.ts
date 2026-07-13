/**
 * TLS Fingerprint Type Augmentation
 *
 * The actual fingerprint capture and middleware logic now lives in server.ts
 * (inline Express middleware) because it needs access to the FP_KEY symbol
 * and the net/tls server chain.
 *
 * This file keeps the Express Request type augmentation so all route handlers
 * get proper TypeScript types for req.tlsFingerprint.
 */

import { FingerprintResult } from "../fingerprint/engine";
import { ScoringResult } from "../db/scoringService";

export interface TLSFingerprintAttachment {
  fingerprint: FingerprintResult;
  scoring: ScoringResult;
}

// Augment Express Request globally
declare global {
  namespace Express {
    interface Request {
      tlsFingerprint?: TLSFingerprintAttachment;
    }
  }
}

export {};
