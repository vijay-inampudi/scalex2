import { select } from '@evershop/postgres-query-builder';
import { camelCase } from '../../../../../lib/util/camelCase.js';

export default {
  Query: {
    botActionCatalog: async (_, __, { pool }) => {
      const rows = await select()
        .from('bot_action')
        .orderBy('bot_action.sort_order', 'ASC')
        .execute(pool);
      return rows.map((row) => camelCase(row));
    }
  }
};
