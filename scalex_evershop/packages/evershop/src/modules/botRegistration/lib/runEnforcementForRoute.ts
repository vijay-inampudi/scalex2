import { insert, select } from '@evershop/postgres-query-builder';
import { pool } from '../../../lib/postgres/connection.js';
import type { BotAuthorization } from './authorization.js';
import { extractFacts } from './extractFacts.js';
import { evaluateForEnforcement } from './policyEngine.js';
import type { Decision, EvaluationContext } from './policyEngine.js';
import { resolveActionForRoute } from './routeActionMap.js';

const PENDING_TTL_MS = 30 * 60 * 1000;

export interface EnforcementResult {
  decision: Decision;
  actionCode: string | null;
  pendingUuid?: string;
}

interface MinimalRequest {
  params?: Record<string, string>;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
}

/**
 * The one shared enforcement call — used by both the page-region
 * (botGate.ts) and api-region (enforceBotAuthorization.ts) hooks so the
 * pipeline invocation, pending-confirmation creation, and audit logging
 * can't drift between the two regions.
 */
export async function runEnforcementForRoute(
  request: MinimalRequest,
  authorization: BotAuthorization,
  routeId: string
): Promise<EnforcementResult> {
  const actionCode = resolveActionForRoute(routeId);
  if (!actionCode) {
    return { decision: { type: 'allow' }, actionCode: null };
  }

  const facts = await extractFacts(actionCode, request);
  const pendingIdInput =
    (request.query?.pending_id as string | undefined) ||
    (request.body?.pending_id as string | undefined) ||
    undefined;

  const ctx: EvaluationContext = {
    botRegistrationId: authorization.botRegistrationId,
    actionCode,
    authorization,
    routeId,
    cartValue: facts.cartValue,
    categoryIds: facts.categoryIds,
    pendingId: pendingIdInput
  };

  const decision = await evaluateForEnforcement(ctx);

  let pendingUuid = pendingIdInput;
  let pendingNumericId: number | null = null;

  if (decision.type === 'require_confirmation' && !pendingIdInput) {
    // Fresh attempt just got flagged for the first time — open a new pending record.
    const expiresAt = new Date(Date.now() + PENDING_TTL_MS).toISOString();
    const row = await insert('bot_action_pending')
      .given({
        bot_registration_id: authorization.botRegistrationId,
        action_code: actionCode,
        route_id: routeId,
        context_snapshot: JSON.stringify({
          cartValue: facts.cartValue ?? null,
          categoryIds: facts.categoryIds ?? []
        }),
        requires_user_confirm: decision.requiresUserConfirm,
        requires_admin_review: decision.requiresAdminReview,
        user_confirm_status: decision.requiresUserConfirm ? 'pending' : 'not_required',
        admin_review_status: decision.requiresAdminReview ? 'pending' : 'not_required',
        expires_at: expiresAt
      })
      .execute(pool);
    pendingUuid = row.uuid;
    pendingNumericId = row.bot_action_pending_id;
  } else if (pendingIdInput) {
    const existing = await select()
      .from('bot_action_pending')
      .where('uuid', '=', pendingIdInput)
      .load(pool);
    pendingNumericId = existing?.bot_action_pending_id ?? null;
  }

  await insert('bot_audit_log')
    .given({
      bot_registration_id: authorization.botRegistrationId,
      action_code: actionCode,
      route_id: routeId,
      decision: decision.type,
      reason: decision.type === 'allow' ? 'Allowed' : decision.reason,
      request_meta: JSON.stringify({
        cartValue: facts.cartValue ?? null,
        categoryIds: facts.categoryIds ?? []
      }),
      pending_id: pendingNumericId
    })
    .execute(pool);

  return { decision, actionCode, pendingUuid };
}
