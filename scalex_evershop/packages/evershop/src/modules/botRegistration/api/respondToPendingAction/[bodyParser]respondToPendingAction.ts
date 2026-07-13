import { select, update } from '@evershop/postgres-query-builder';
import type { NextFunction } from 'express';
import { pool } from '../../../../lib/postgres/connection.js';
import {
  INVALID_PAYLOAD,
  NOT_FOUND,
  INTERNAL_SERVER_ERROR,
  OK
} from '../../../../lib/util/httpStatus.js';
import { error } from '../../../../lib/log/logger.js';
import type { EvershopRequest } from '../../../../types/request.js';
import type { EvershopResponse } from '../../../../types/response.js';

const ALLOWED_DECISIONS = ['confirmed', 'rejected'];

/**
 * The shopper's response to a hosted confirmation link (§8 of the
 * authorization design) — simulates "the bot's user clicking approve/reject"
 * without real webhook delivery. Only touches user_confirm_status; admin
 * review is a separate, admin-authenticated flow.
 */
export default async (
  request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const { uuid } = request.params as { uuid: string };
    const body = request.body as { decision?: string };

    if (!body.decision || !ALLOWED_DECISIONS.includes(body.decision)) {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: {
          status: INVALID_PAYLOAD,
          message: `decision must be one of: ${ALLOWED_DECISIONS.join(', ')}`
        }
      });
      return;
    }

    const pending = await select()
      .from('bot_action_pending')
      .where('uuid', '=', uuid)
      .load(pool);

    if (!pending) {
      response.status(NOT_FOUND);
      response.json({ error: { status: NOT_FOUND, message: 'Confirmation request not found' } });
      return;
    }

    if (!pending.requires_user_confirm) {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: { status: INVALID_PAYLOAD, message: 'This action does not require shopper confirmation' }
      });
      return;
    }

    if (pending.user_confirm_status !== 'pending') {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: {
          status: INVALID_PAYLOAD,
          message: `This confirmation has already been resolved (${pending.user_confirm_status})`
        }
      });
      return;
    }

    if (new Date(pending.expires_at).getTime() < Date.now()) {
      await update('bot_action_pending')
        .given({ user_confirm_status: 'expired' })
        .where('bot_action_pending_id', '=', pending.bot_action_pending_id)
        .execute(pool);
      response.status(INVALID_PAYLOAD);
      response.json({ error: { status: INVALID_PAYLOAD, message: 'This confirmation request has expired' } });
      return;
    }

    await update('bot_action_pending')
      .given({ user_confirm_status: body.decision })
      .where('bot_action_pending_id', '=', pending.bot_action_pending_id)
      .execute(pool);

    response.status(OK);
    response.$body = {
      data: {
        uuid,
        userConfirmStatus: body.decision,
        message: `Response recorded: ${body.decision}.`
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
