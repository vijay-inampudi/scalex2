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

const ALLOWED_DECISIONS = ['approved', 'rejected'];

/** Admin-side counterpart to respondToPendingAction — only touches admin_review_status. */
export default async (
  request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const { uuid } = request.params as { uuid: string };
    const body = request.body as { decision?: string; note?: string };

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
      response.json({ error: { status: NOT_FOUND, message: 'Review request not found' } });
      return;
    }

    if (!pending.requires_admin_review) {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: { status: INVALID_PAYLOAD, message: 'This action does not require admin review' }
      });
      return;
    }

    const currentUser = request.getCurrentUser?.();

    await update('bot_action_pending')
      .given({
        admin_review_status: body.decision,
        admin_reviewed_by: currentUser?.admin_user_id ?? null,
        admin_review_note: body.note ?? null
      })
      .where('bot_action_pending_id', '=', pending.bot_action_pending_id)
      .execute(pool);

    response.status(OK);
    response.$body = {
      data: {
        uuid,
        adminReviewStatus: body.decision,
        message: `Review recorded: ${body.decision}.`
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
