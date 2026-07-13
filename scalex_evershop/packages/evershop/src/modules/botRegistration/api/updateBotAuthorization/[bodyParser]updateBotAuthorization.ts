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

export default async (
  request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const { uuid } = request.params as { uuid: string };
    const body = request.body as { policy_id?: number | string | null; access_expires_at?: string | null };

    const existing = await select()
      .from('bot_registration')
      .where('uuid', '=', uuid)
      .load(pool);

    if (!existing) {
      response.status(NOT_FOUND);
      response.json({ error: { status: NOT_FOUND, message: 'Registration not found' } });
      return;
    }

    const updateData: Record<string, unknown> = {};

    if (body.policy_id !== undefined) {
      if (body.policy_id === null) {
        updateData.policy_id = null;
      } else {
        const policyId = Number(body.policy_id);
        if (Number.isNaN(policyId)) {
          response.status(INVALID_PAYLOAD);
          response.json({ error: { status: INVALID_PAYLOAD, message: 'policy_id must be a number' } });
          return;
        }
        const policy = await select()
          .from('bot_policy')
          .where('bot_policy_id', '=', policyId)
          .load(pool);
        if (!policy) {
          response.status(INVALID_PAYLOAD);
          response.json({ error: { status: INVALID_PAYLOAD, message: 'policy_id does not reference an existing policy' } });
          return;
        }
        updateData.policy_id = policyId;
      }
    }

    if (body.access_expires_at !== undefined) {
      updateData.access_expires_at = body.access_expires_at || null;
    }

    if (Object.keys(updateData).length === 0) {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: { status: INVALID_PAYLOAD, message: 'Nothing to update: provide policy_id and/or access_expires_at' }
      });
      return;
    }

    await update('bot_registration')
      .given(updateData)
      .where('uuid', '=', uuid)
      .execute(pool);

    const updated = await select()
      .from('bot_registration')
      .where('uuid', '=', uuid)
      .load(pool);

    response.status(OK);
    response.$body = {
      data: {
        uuid: updated.uuid,
        policyId: updated.policy_id,
        accessExpiresAt: updated.access_expires_at,
        message: 'Bot authorization updated.'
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
