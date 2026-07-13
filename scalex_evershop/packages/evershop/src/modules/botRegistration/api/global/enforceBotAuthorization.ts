import type { NextFunction, Response } from 'express';
import type { EvershopRequest } from '../../../../types/request.js';
import { loadBotAuthorization, isBotAuthorizationExpired } from '../../lib/authorization.js';
import { resolveBotIdentity } from '../../lib/resolveBotIdentity.js';
import { runEnforcementForRoute } from '../../lib/runEnforcementForRoute.js';
import { sendUnauthorizedResponse } from '../../lib/unauthorizedResponse.js';

/**
 * Api-region equivalent of botGate.ts — EverShop splits middleware into
 * isolated 'pages'/'api' pools, so the page-region global hook never runs
 * for api/* routes. This is the hook for "run on every API route" (mirrors
 * the existing modules/base/api/global/context.js precedent).
 *
 * Gates on a resolvable bot identity (X-Bot-Key / JWT), not the X-Is-Bot
 * header — an authenticated bot API request is unambiguous, unlike a page
 * view where a detection script has to flag likely-bot traffic. An unknown
 * bot flagged by X-Is-Bot but without valid credentials is still blocked.
 */
export default async function enforceBotAuthorization(
  request: EvershopRequest,
  response: Response,
  next: NextFunction
) {
  const req = request as unknown as Record<string, unknown>;
  const isBotHeader = request.headers['x-is-bot'] as string | undefined;

  const bot = await resolveBotIdentity(
    request.headers as Record<string, string | string[] | undefined>
  );

  if (!bot) {
    if (isBotHeader === '1') {
      return sendUnauthorizedResponse(
        request,
        response,
        'Bot detected but not registered on this platform. Please register your bot to gain access.',
        { redirectPath: '/bot/register' }
      );
    }
    return next();
  }

  req.botRegistration = bot;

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
  const { decision, actionCode, pendingUuid } = await runEnforcementForRoute(
    request as unknown as {
      params?: Record<string, string>;
      body?: Record<string, unknown>;
      query?: Record<string, unknown>;
    },
    authorization,
    routeId
  );

  if (decision.type === 'allow') {
    return next();
  }

  if (decision.type === 'require_confirmation') {
    response.status(202);
    response.json({
      data: {
        status: 'pending_confirmation',
        actionCode,
        pendingId: pendingUuid,
        requiresUserConfirm: decision.requiresUserConfirm,
        requiresAdminReview: decision.requiresAdminReview,
        reason: decision.reason,
        confirmUrl: pendingUuid ? `/bot/confirm/${pendingUuid}` : undefined
      }
    });
    return;
  }

  return sendUnauthorizedResponse(request, response, decision.reason, {
    botName: bot.bot_name,
    actionCode: actionCode ?? undefined
  });
}
