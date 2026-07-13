import { execute, insertOnUpdate } from '@evershop/postgres-query-builder';
import { ACTION_CATALOG } from '../lib/actionCatalog.js';

export default async (connection) => {
  await execute(
    connection,
    `CREATE TABLE IF NOT EXISTS "bot_action" (
  "action_code" varchar(64) PRIMARY KEY,
  "category" varchar(32) NOT NULL,
  "label" varchar(128) NOT NULL,
  "risk_level" varchar(16) NOT NULL DEFAULT 'low',
  "sort_order" int NOT NULL DEFAULT 0
)`
  );

  for (const action of ACTION_CATALOG) {
    await insertOnUpdate('bot_action', ['action_code'])
      .given({
        action_code: action.actionCode,
        category: action.category,
        label: action.label,
        risk_level: action.riskLevel,
        sort_order: action.sortOrder
      })
      .execute(connection);
  }
};
