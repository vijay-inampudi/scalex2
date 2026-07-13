import { select } from '@evershop/postgres-query-builder';
import { camelCase } from '../../../../../lib/util/camelCase.js';

async function getBotAuditLogs(filters = [], pool) {
  const query = select().from('bot_audit_log');
  query.orderBy('bot_audit_log.bot_audit_log_id', 'DESC');

  const currentFilters = [];

  const decisionFilter = filters.find((f) => f.key === 'decision');
  if (decisionFilter) {
    query.where('bot_audit_log.decision', '=', decisionFilter.value);
    currentFilters.push(decisionFilter);
  }

  const botFilter = filters.find((f) => f.key === 'bot_registration_id');
  if (botFilter) {
    query.where('bot_audit_log.bot_registration_id', '=', botFilter.value);
    currentFilters.push(botFilter);
  }

  const pageFilter = filters.find((f) => f.key === 'page');
  const limitFilter = filters.find((f) => f.key === 'limit');
  const limit = limitFilter ? parseInt(limitFilter.value, 10) : 20;
  const page = pageFilter ? parseInt(pageFilter.value, 10) : 1;
  const offset = (page - 1) * limit;

  const countQuery = query.clone();
  countQuery.select('COUNT(bot_audit_log.bot_audit_log_id)', 'total');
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
    botAuditLogs: async (_, { filters = [] }, { pool }) => {
      return getBotAuditLogs(filters, pool);
    }
  },
  BotAuditLog: {
    botRegistration: async (log, _, { pool }) => {
      if (!log.botRegistrationId) return null;
      const row = await select()
        .from('bot_registration')
        .where('bot_registration_id', '=', log.botRegistrationId)
        .load(pool);
      return row ? camelCase(row) : null;
    }
  }
};
