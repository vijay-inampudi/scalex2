import { select } from '@evershop/postgres-query-builder';
import type { Pool, PoolClient } from 'pg';
import { pool } from '../../../lib/postgres/connection.js';

export interface BotAuthorization {
  botRegistrationId: number;
  policyId: number;
  policyName: string;
  allowedActions: Set<string>;
  maxRequestsPerMinute: number;
  maxCartValue: number | null;
  adminReviewCartValueThreshold: number | null;
  allowedCategoryIds: number[];
  accessExpiresAt: string | null;
}

function parseJsonArray(val: unknown): unknown[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Resolves a bot's effective authorization by following bot_registration.policy_id
 * to its bot_policy row + bot_policy_action grants. Returns null if the bot has
 * no policy assigned yet (approved but not yet configured by an admin).
 */
export async function loadBotAuthorization(
  botRegistrationId: number,
  connection: Pool | PoolClient = pool
): Promise<BotAuthorization | null> {
  const registration = await select()
    .from('bot_registration')
    .where('bot_registration_id', '=', botRegistrationId)
    .load(connection);

  if (!registration || !registration.policy_id) {
    return null;
  }

  const policy = await select()
    .from('bot_policy')
    .where('bot_policy_id', '=', registration.policy_id)
    .load(connection);

  if (!policy) {
    return null;
  }

  const grants = await select()
    .from('bot_policy_action')
    .where('bot_policy_id', '=', policy.bot_policy_id)
    .execute(connection);

  return {
    botRegistrationId,
    policyId: policy.bot_policy_id,
    policyName: policy.name,
    allowedActions: new Set(grants.map((grant: { action_code: string }) => grant.action_code)),
    maxRequestsPerMinute: policy.max_requests_per_minute,
    maxCartValue: policy.max_cart_value !== null ? Number(policy.max_cart_value) : null,
    adminReviewCartValueThreshold:
      policy.admin_review_cart_value_threshold !== null
        ? Number(policy.admin_review_cart_value_threshold)
        : null,
    allowedCategoryIds: parseJsonArray(policy.allowed_category_ids) as number[],
    accessExpiresAt: registration.access_expires_at ?? null
  };
}

export function isBotAuthorizationExpired(auth: Pick<BotAuthorization, 'accessExpiresAt'>): boolean {
  return !!auth.accessExpiresAt && new Date(auth.accessExpiresAt).getTime() < Date.now();
}

export function isBotActionAllowed(
  auth: BotAuthorization | null,
  actionCode: string
): boolean {
  if (!auth || isBotAuthorizationExpired(auth)) return false;
  return auth.allowedActions.has(actionCode);
}
