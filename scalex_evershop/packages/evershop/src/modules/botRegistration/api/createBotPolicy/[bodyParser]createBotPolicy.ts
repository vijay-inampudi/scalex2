import { insert, select } from '@evershop/postgres-query-builder';
import type { NextFunction } from 'express';
import { pool } from '../../../../lib/postgres/connection.js';
import {
  INVALID_PAYLOAD,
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
    const body = request.body as Record<string, unknown>;

    const validationError = validatePolicyPayload(body);
    if (validationError) {
      response.status(INVALID_PAYLOAD);
      response.json({ error: { status: INVALID_PAYLOAD, message: validationError } });
      return;
    }

    const fields = extractPolicyFields(body);

    const existing = await select()
      .from('bot_policy')
      .where('name', '=', fields.name)
      .load(pool);
    if (existing) {
      response.status(INVALID_PAYLOAD);
      response.json({
        error: { status: INVALID_PAYLOAD, message: 'A policy with this name already exists' }
      });
      return;
    }

    const policy = await insert('bot_policy')
      .given({
        name: fields.name,
        description: fields.description,
        is_system: false,
        max_requests_per_minute: fields.max_requests_per_minute,
        max_cart_value: fields.max_cart_value,
        admin_review_cart_value_threshold: fields.admin_review_cart_value_threshold,
        allowed_category_ids: fields.allowed_category_ids
      })
      .execute(pool);

    for (const actionCode of fields.action_codes) {
      await insert('bot_policy_action')
        .given({ bot_policy_id: policy.bot_policy_id, action_code: actionCode })
        .execute(pool);
    }

    response.status(OK);
    response.$body = {
      data: {
        uuid: policy.uuid,
        botPolicyId: policy.bot_policy_id,
        name: policy.name,
        message: 'Policy created.'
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
