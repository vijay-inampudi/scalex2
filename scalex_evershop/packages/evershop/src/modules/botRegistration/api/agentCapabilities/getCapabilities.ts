import type { NextFunction } from 'express';
import { INVALID_PAYLOAD, INTERNAL_SERVER_ERROR, OK } from '../../../../lib/util/httpStatus.js';
import { error } from '../../../../lib/log/logger.js';
import type { EvershopRequest } from '../../../../types/request.js';
import type { EvershopResponse } from '../../../../types/response.js';
import { ACTION_CATALOG } from '../../lib/actionCatalog.js';
import type { BotAuthorization } from '../../lib/authorization.js';
import { evaluateForReflection } from '../../lib/policyEngine.js';

/**
 * Reflect-mode capabilities check — a frontend (or agent-friendly page)
 * calls this once to learn which actions this bot can attempt, and hides
 * the rest. Runs the exact same evaluator pipeline as real enforcement
 * (policyEngine.ts), just without live cart/category facts, so it can't
 * drift out of sync with what will actually be permitted at call time.
 * Enforcement on the real endpoints always stays authoritative regardless
 * of what this endpoint reported.
 */
export default async (
  request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const req = request as unknown as { botAuthorization?: BotAuthorization };
    const authorization = req.botAuthorization;

    if (!authorization) {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: {
          status: INVALID_PAYLOAD,
          message: 'Valid bot credentials (X-Bot-Key or Authorization: Bearer) are required'
        }
      });
      return;
    }

    const capabilities = await Promise.all(
      ACTION_CATALOG.map(async (action) => {
        const decision = await evaluateForReflection({
          botRegistrationId: authorization.botRegistrationId,
          actionCode: action.actionCode,
          authorization,
          routeId: ''
        });
        return {
          actionCode: action.actionCode,
          category: action.category,
          allowed: decision.type !== 'block',
          requiresConfirmation: decision.type === 'require_confirmation'
        };
      })
    );

    response.status(OK);
    response.$body = {
      data: {
        policyName: authorization.policyName,
        capabilities
      }
    };
    next();
  } catch (e) {
    error(e);
    response.status(INTERNAL_SERVER_ERROR);
    response.json({
      error: { status: INTERNAL_SERVER_ERROR, message: (e as Error).message }
    });
  }
};
