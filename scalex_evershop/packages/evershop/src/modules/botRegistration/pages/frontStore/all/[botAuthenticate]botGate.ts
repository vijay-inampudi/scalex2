import type { NextFunction, Response } from 'express';
import type { EvershopRequest } from '../../../../../types/request.js';
import { loadBotAuthorization, isBotAuthorizationExpired } from '../../../lib/authorization.js';
import { runEnforcementForRoute } from '../../../lib/runEnforcementForRoute.js';
import { sendUnauthorizedResponse } from '../../../lib/unauthorizedResponse.js';

type BotRecord = {
  bot_registration_id: number;
  uuid: string;
  bot_name: string;
  organization_name: string;
  status: string;
};

/**
 * Bot gate middleware — runs after botAuthenticate.ts, on every frontStore
 * page route.
 *
 * When the Python bot-detection script signals X-Is-Bot: 1 on the request:
 *   - Approved bot with an active policy → resolves req.botAuthorization,
 *     then runs the same evaluator pipeline used on API routes
 *     (runEnforcementForRoute) so page views (category/product/search/
 *     checkout) are gated identically to cart/checkout mutations.
 *   - Approved bot with no policy assigned yet, or an expired policy → blocked
 *   - Pending registration                → 403 blocked
 *   - Rejected registration                → 403 blocked
 *   - Unknown / unregistered               → 403 blocked, redirected to /bot/register
 *
 * Requests with no X-Is-Bot: 1 header pass through untouched (normal users).
 */
export default async function botGate(
  request: EvershopRequest,
  response: Response,
  next: NextFunction
) {
  const isBotHeader = request.headers['x-is-bot'] as string | undefined;

  if (isBotHeader !== '1') {
    return next();
  }

  const req = request as unknown as Record<string, unknown>;
  const bot = req.botRegistration as BotRecord | undefined;

  if (!bot) {
    return sendUnauthorizedResponse(
      request,
      response,
      'Bot detected but not registered on this platform. Please register your bot to gain access.',
      { redirectPath: '/bot/register' }
    );
  }

  if (bot.status === 'pending') {
    return sendUnauthorizedResponse(
      request,
      response,
      'Your bot registration is awaiting admin approval. Access is blocked until approved.',
      { botName: bot.bot_name }
    );
  }

  if (bot.status === 'rejected') {
    return sendUnauthorizedResponse(
      request,
      response,
      'Your bot registration has been rejected. Contact the platform administrator.',
      { botName: bot.bot_name }
    );
  }

  const authorization = await loadBotAuthorization(bot.bot_registration_id);

  if (!authorization) {
    return sendUnauthorizedResponse(
      request,
      response,
      'Your bot is approved but has no active authorization policy assigned yet. Contact the platform administrator.',
      { botName: bot.bot_name }
    );
  }

  if (isBotAuthorizationExpired(authorization)) {
    return sendUnauthorizedResponse(
      request,
      response,
      'Your bot access has expired. Contact the platform administrator to renew it.',
      { botName: bot.bot_name }
    );
  }

  req.botAuthorization = authorization;

  const routeId = request.currentRoute?.id;
  const { decision, actionCode } = await runEnforcementForRoute(
    request as unknown as { params?: Record<string, string>; body?: Record<string, unknown>; query?: Record<string, unknown> },
    authorization,
    routeId
  );

  if (decision.type === 'allow') {
    return next();
  }

  const reason = decision.type === 'block' ? decision.reason : decision.reason;
  return sendUnauthorizedResponse(request, response, reason, {
    botName: bot.bot_name,
    actionCode: actionCode ?? undefined
  });
}
