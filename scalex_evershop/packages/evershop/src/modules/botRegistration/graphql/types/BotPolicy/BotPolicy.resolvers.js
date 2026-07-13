import { select } from '@evershop/postgres-query-builder';
import { buildUrl } from '../../../../../lib/router/buildUrl.js';
import { camelCase } from '../../../../../lib/util/camelCase.js';

function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return [];
    }
  }
  return [];
}

export default {
  Query: {
    botPolicy: async (_, { uuid }, { pool }) => {
      const row = await select().from('bot_policy').where('uuid', '=', uuid).load(pool);
      return row ? camelCase(row) : null;
    },
    botPolicies: async (_, __, { pool }) => {
      const rows = await select()
        .from('bot_policy')
        .orderBy('bot_policy.is_system', 'DESC')
        .orderBy('bot_policy.name', 'ASC')
        .execute(pool);
      return rows.map((row) => camelCase(row));
    }
  },
  BotPolicy: {
    allowedCategoryIds: (policy) => parseJsonArray(policy.allowedCategoryIds),
    actions: async (policy, _, { pool }) => {
      const grants = await select()
        .from('bot_policy_action')
        .where('bot_policy_id', '=', policy.botPolicyId)
        .execute(pool);
      const actionCodes = grants.map((grant) => grant.action_code);
      if (actionCodes.length === 0) {
        return [];
      }
      const actions = await select()
        .from('bot_action')
        .where('action_code', 'IN', actionCodes)
        .orderBy('bot_action.sort_order', 'ASC')
        .execute(pool);
      return actions.map((row) => camelCase(row));
    },
    editUrl: ({ uuid }) => buildUrl('botPolicyEdit', { uuid }),
    updateApi: ({ uuid }) => buildUrl('updateBotPolicy', { uuid })
  }
};
