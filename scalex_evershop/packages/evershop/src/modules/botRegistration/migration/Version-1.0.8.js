import { execute } from '@evershop/postgres-query-builder';

export default async (connection) => {
  await execute(
    connection,
    `CREATE TABLE IF NOT EXISTS "bot_audit_log" (
  "bot_audit_log_id" BIGINT GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1) PRIMARY KEY,
  "bot_registration_id" INT DEFAULT NULL REFERENCES "bot_registration"("bot_registration_id") ON DELETE SET NULL,
  "action_code" varchar(64) DEFAULT NULL,
  "route_id" varchar(64) NOT NULL,
  "decision" varchar(20) NOT NULL,
  "reason" text NOT NULL,
  "request_meta" jsonb NOT NULL DEFAULT '{}',
  "pending_id" INT DEFAULT NULL REFERENCES "bot_action_pending"("bot_action_pending_id") ON DELETE SET NULL,
  "created_at" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
)`
  );

  await execute(
    connection,
    `CREATE INDEX IF NOT EXISTS "IDX_BOT_AUDIT_LOG_BOT_CREATED" ON "bot_audit_log" ("bot_registration_id", "created_at")`
  );

  await execute(
    connection,
    `CREATE INDEX IF NOT EXISTS "IDX_BOT_AUDIT_LOG_DECISION" ON "bot_audit_log" ("decision")`
  );
};
