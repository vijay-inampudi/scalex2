import { del, insert, select, update } from '@evershop/postgres-query-builder';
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
import { validatePolicyPayload, extractPolicyFields } from '../../lib/policyPayload.js';

export default async (
  request: EvershopRequest,
  response: EvershopResponse,
  next: NextFunction
) => {
  try {
    const { uuid } = request.params as { uuid: string };
    const body = request.body as Record<string, unknown>;

    const existing = await select().from('bot_policy').where('uuid', '=', uuid).load(pool);
    if (!existing) {
      response.status(NOT_FOUND);
      response.json({ error: { status: NOT_FOUND, message: 'Policy not found' } });
      return;
    }

    const validationError = validatePolicyPayload(body);
    if (validationError) {
      response.status(INVALID_PAYLOAD);
      response.json({ error: { status: INVALID_PAYLOAD, message: validationError } });
      return;
    }

    const fields = extractPolicyFields(body);

    if (fields.name !== existing.name) {
      const nameClash = await select()
        .from('bot_policy')
        .where('name', '=', fields.name)
        .load(pool);
      if (nameClash) {
        response.status(INVALID_PAYLOAD);
        response.json({
          error: { status: INVALID_PAYLOAD, message: 'A policy with this name already exists' }
        });
        return;
      }
    }

    await update('bot_policy')
      .given({
        name: fields.name,
        description: fields.description,
        max_requests_per_minute: fields.max_requests_per_minute,
        max_cart_value: fields.max_cart_value,
        admin_review_cart_value_threshold: fields.admin_review_cart_value_threshold,
        allowed_category_ids: fields.allowed_category_ids
      })
      .where('uuid', '=', uuid)
      .execute(pool);

    // Sync the action set: clear and re-insert rather than diffing.
    await del('bot_policy_action')
      .where('bot_policy_id', '=', existing.bot_policy_id)
      .execute(pool);
    for (const actionCode of fields.action_codes) {
      await insert('bot_policy_action')
        .given({ bot_policy_id: existing.bot_policy_id, action_code: actionCode })
        .execute(pool);
    }

    response.status(OK);
    response.$body = {
      data: {
        uuid,
        name: fields.name,
        message: 'Policy updated.'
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
