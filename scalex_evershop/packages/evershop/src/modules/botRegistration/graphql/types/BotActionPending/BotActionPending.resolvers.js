import { select } from '@evershop/postgres-query-builder';
import { buildUrl } from '../../../../../lib/router/buildUrl.js';
import { camelCase } from '../../../../../lib/util/camelCase.js';

function parseSnapshot(val) {
  if (val && typeof val === 'object') return val;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return {};
    }
  }
  return {};
}

async function getBotActionPendings(filters = [], pool) {
  const query = select().from('bot_action_pending');
  query.orderBy('bot_action_pending.bot_action_pending_id', 'DESC');

  const currentFilters = [];

  const statusFilter = filters.find((f) => f.key === 'status');
  if (statusFilter && statusFilter.value === 'awaiting_admin_review') {
    query
      .where('bot_action_pending.requires_admin_review', '=', true)
      .and('bot_action_pending.admin_review_status', '=', 'pending');
    currentFilters.push(statusFilter);
  }

  const pageFilter = filters.find((f) => f.key === 'page');
  const limitFilter = filters.find((f) => f.key === 'limit');
  const limit = limitFilter ? parseInt(limitFilter.value, 10) : 20;
  const page = pageFilter ? parseInt(pageFilter.value, 10) : 1;
  const offset = (page - 1) * limit;

  const countQuery = query.clone();
  countQuery.select('COUNT(bot_action_pending.bot_action_pending_id)', 'total');
  countQuery.removeOrderBy();
  countQuery.removeLimit();

  query.limit(offset, limit);

  const [items, countResult] = await Promise.all([
    query.execute(pool),
    countQuery.execute(pool)
  ]);

  return {
    items: items.map((row) => camelCase(row)),
    total: parseInt(countResult[0]?.total ?? 0, 10),
    currentFilters
  };
}

export default {
  Query: {
    botActionPending: async (_, { uuid }, { pool }) => {
      const row = await select()
        .from('bot_action_pending')
        .where('uuid', '=', uuid)
        .load(pool);
      return row ? camelCase(row) : null;
    },
    botActionPendings: async (_, { filters = [] }, { pool }) => {
      return getBotActionPendings(filters, pool);
    }
  },
  BotActionPending: {
    cartValue: (pending) => {
      const snapshot = parseSnapshot(pending.contextSnapshot);
      return snapshot.cartValue ?? null;
    },
    botRegistration: async (pending, _, { pool }) => {
      const row = await select()
        .from('bot_registration')
        .where('bot_registration_id', '=', pending.botRegistrationId)
        .load(pool);
      return row ? camelCase(row) : null;
    },
    respondApi: ({ uuid }) => buildUrl('respondToPendingAction', { uuid }),
    reviewApi: ({ uuid }) => buildUrl('reviewPendingAction', { uuid })
  }
};
