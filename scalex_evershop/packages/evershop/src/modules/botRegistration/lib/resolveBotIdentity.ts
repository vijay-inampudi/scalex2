import { select } from '@evershop/postgres-query-builder';
import { pool } from '../../../lib/postgres/connection.js';
import { verifyRsaJwt } from './crypto.js';

export interface BotRecord {
  bot_registration_id: number;
  uuid: string;
  bot_name: string;
  organization_name: string;
  status: string;
  policy_id: number | null;
  access_expires_at: string | null;
  api_key: string | null;
  [key: string]: unknown;
}

type Headers = Record<string, string | string[] | undefined>;

/**
 * Resolves a bot's identity from request headers — shared by both the
 * page-region (pages/frontStore/all/botAuthenticate.ts) and api-region
 * (api/global/enforceBotAuthorization.ts) middleware so the JWT/key
 * verification logic lives in exactly one place.
 *
 * Supports two flows:
 *
 * Flow A – Direct key (stateless, one DB lookup per request):
 *   Bot sends: X-Bot-Key: <base64(publicKeyPem)>
 *
 * Flow B – JWT Bearer (recommended after obtaining a token from POST /api/bot/token):
 *   Bot sends: Authorization: Bearer <rs256-jwt>
 *
 * Returns null for regular (non-bot) requests without hitting the DB at all.
 */
export async function resolveBotIdentity(headers: Headers): Promise<BotRecord | null> {
  const authHeader = headers['authorization'] as string | undefined;
  const botKeyHeader = headers['x-bot-key'] as string | undefined;

  if (!botKeyHeader && !authHeader?.startsWith('Bearer ')) {
    return null;
  }

  // Flow B: JWT bearer token
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      const rawPayload = Buffer.from(parts[1], 'base64url').toString('utf8');
      const { botUuid } = JSON.parse(rawPayload) as { botUuid?: string };
      if (!botUuid) return null;

      const bot = (await select()
        .from('bot_registration')
        .where('uuid', '=', botUuid)
        .load(pool)) as BotRecord | null;

      if (bot && bot.status === 'approved' && bot.api_key) {
        verifyRsaJwt(token, bot.api_key);
        return bot;
      }
      return null;
    } catch {
      // Invalid or expired JWT — treat as unauthenticated
      return null;
    }
  }

  // Flow A: Direct public key header
  if (botKeyHeader) {
    try {
      const publicKeyPem = Buffer.from(botKeyHeader, 'base64').toString('utf8');
      const bot = (await select()
        .from('bot_registration')
        .where('api_key', '=', publicKeyPem)
        .load(pool)) as BotRecord | null;

      return bot && bot.status === 'approved' ? bot : null;
    } catch {
      return null;
    }
  }

  return null;
}
