import { select, update } from '@evershop/postgres-query-builder';
import { pool } from '../../../lib/postgres/connection.js';
import type { BotAuthorization } from './authorization.js';
import { isBotAuthorizationExpired } from './authorization.js';
import { checkAndRecordRequest } from './rateLimiter.js';

export interface EvaluationContext {
  botRegistrationId: number;
  actionCode: string;
  authorization: BotAuthorization;
  routeId: string;
  cartValue?: number;
  categoryIds?: number[];
  pendingId?: string;
}

export type Decision =
  | { type: 'allow' }
  | { type: 'block'; reason: string }
  | {
      type: 'require_confirmation';
      requiresUserConfirm: boolean;
      requiresAdminReview: boolean;
      reason: string;
    };

type Mode = 'enforce' | 'reflect';
type Evaluator = (ctx: EvaluationContext, mode: Mode) => Promise<Decision | null> | Decision | null;

function checkAccessExpiry(ctx: EvaluationContext): Decision | null {
  if (isBotAuthorizationExpired(ctx.authorization)) {
    return { type: 'block', reason: 'Bot access has expired' };
  }
  return null;
}

function checkActionMembership(ctx: EvaluationContext): Decision | null {
  if (!ctx.authorization.allowedActions.has(ctx.actionCode)) {
    return {
      type: 'block',
      reason: `Action "${ctx.actionCode}" is not granted by policy "${ctx.authorization.policyName}"`
    };
  }
  return null;
}

function checkCategoryScope(ctx: EvaluationContext): Decision | null {
  const allowed = ctx.authorization.allowedCategoryIds;
  if (!allowed || allowed.length === 0) return null; // empty = all categories allowed
  if (!ctx.categoryIds || ctx.categoryIds.length === 0) return null; // no live facts — nothing to check
  const disallowed = ctx.categoryIds.filter((id) => !allowed.includes(id));
  if (disallowed.length > 0) {
    return {
      type: 'block',
      reason: `Category ${disallowed.join(', ')} is outside the policy's allowed categories`
    };
  }
  return null;
}

function checkRateLimit(ctx: EvaluationContext, mode: Mode): Decision | null {
  if (mode === 'reflect') return null; // don't consume the limiter just for a capabilities check
  const { limited } = checkAndRecordRequest(ctx.botRegistrationId, ctx.authorization.maxRequestsPerMinute);
  if (limited) {
    return {
      type: 'block',
      reason: `Exceeded ${ctx.authorization.maxRequestsPerMinute} requests/minute`
    };
  }
  return null;
}

function parseSnapshot(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object') return val as Record<string, unknown>;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return {};
    }
  }
  return {};
}

async function checkPendingConfirmation(ctx: EvaluationContext, mode: Mode): Promise<Decision | null> {
  if (mode === 'reflect' || !ctx.pendingId) return null;

  const pending = await select()
    .from('bot_action_pending')
    .where('uuid', '=', ctx.pendingId)
    .load(pool);

  if (!pending) {
    return { type: 'block', reason: 'pending_id does not reference a known confirmation request' };
  }
  if (
    pending.bot_registration_id !== ctx.botRegistrationId ||
    pending.action_code !== ctx.actionCode
  ) {
    return { type: 'block', reason: 'pending_id does not match this bot/action' };
  }
  if (pending.consumed_at) {
    return { type: 'block', reason: 'This confirmation has already been used' };
  }

  const snapshot = parseSnapshot(pending.context_snapshot);
  if ((snapshot.cartValue ?? null) !== (ctx.cartValue ?? null)) {
    return {
      type: 'block',
      reason: 'Cart contents changed since confirmation was requested — re-submit for a fresh confirmation'
    };
  }

  if (pending.user_confirm_status === 'rejected' || pending.admin_review_status === 'rejected') {
    return { type: 'block', reason: 'This action was rejected during confirmation/review' };
  }

  const userOk = ['not_required', 'confirmed'].includes(pending.user_confirm_status);
  const adminOk = ['not_required', 'approved'].includes(pending.admin_review_status);

  if (userOk && adminOk) {
    await update('bot_action_pending')
      .given({ consumed_at: new Date().toISOString() })
      .where('bot_action_pending_id', '=', pending.bot_action_pending_id)
      .execute(pool);
    return { type: 'allow' };
  }

  return {
    type: 'require_confirmation',
    requiresUserConfirm: !userOk,
    requiresAdminReview: !adminOk,
    reason: 'Still awaiting confirmation/review clearance'
  };
}

/**
 * checkout.place_order always needs shopper (user_confirm) sign-off — it's
 * the one irreversible, financial action. admin_review is a separate,
 * stackable flag gated by admin_review_cart_value_threshold. Both flags are
 * computed together in one evaluator (a prior version split this into two
 * evaluators that could short-circuit each other, silently dropping
 * requiresUserConfirm when only the value threshold fired).
 */
function checkPlaceOrderConfirmation(ctx: EvaluationContext): Decision | null {
  if (ctx.actionCode !== 'checkout.place_order') return null;
  if (ctx.cartValue === undefined) return null; // no live cart facts (reflect mode) — nothing to gate on

  const { maxCartValue, adminReviewCartValueThreshold } = ctx.authorization;
  const cartValue = ctx.cartValue;

  if (maxCartValue !== null && cartValue > maxCartValue) {
    return {
      type: 'block',
      reason: `Cart value $${cartValue} exceeds policy max_cart_value $${maxCartValue}`
    };
  }

  const requiresAdminReview =
    adminReviewCartValueThreshold !== null && cartValue > adminReviewCartValueThreshold;

  return {
    type: 'require_confirmation',
    requiresUserConfirm: true,
    requiresAdminReview,
    reason: requiresAdminReview
      ? `Order value $${cartValue} requires shopper confirmation and admin review (over $${adminReviewCartValueThreshold})`
      : `Order value $${cartValue} requires shopper confirmation`
  };
}

const EVALUATORS: Evaluator[] = [
  checkAccessExpiry,
  checkActionMembership,
  checkCategoryScope,
  checkRateLimit,
  checkPendingConfirmation,
  checkPlaceOrderConfirmation
];

async function runPipeline(ctx: EvaluationContext, mode: Mode): Promise<Decision> {
  for (const evaluator of EVALUATORS) {
    const result = await evaluator(ctx, mode);
    if (result) return result;
  }
  return { type: 'allow' };
}

/** Real enforcement call — live facts, every call meant to be audit-logged by the caller. */
export function evaluateForEnforcement(ctx: EvaluationContext): Promise<Decision> {
  return runPipeline(ctx, 'enforce');
}

/** Capabilities-endpoint call — same evaluators, no live cart/category facts. */
export function evaluateForReflection(ctx: EvaluationContext): Promise<Decision> {
  return runPipeline(ctx, 'reflect');
}
