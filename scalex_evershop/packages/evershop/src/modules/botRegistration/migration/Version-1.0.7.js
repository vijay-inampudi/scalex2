import { execute } from '@evershop/postgres-query-builder';

export default async (connection) => {
  await execute(
    connection,
    `CREATE TABLE IF NOT EXISTS "bot_action_pending" (
  "bot_action_pending_id" INT GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1) PRIMARY KEY,
  "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
  "bot_registration_id" INT NOT NULL REFERENCES "bot_registration"("bot_registration_id") ON DELETE CASCADE,
  "action_code" varchar(64) NOT NULL REFERENCES "bot_action"("action_code"),
  "route_id" varchar(64) NOT NULL,
  "context_snapshot" jsonb NOT NULL DEFAULT '{}',
  "requires_user_confirm" boolean NOT NULL DEFAULT false,
  "requires_admin_review" boolean NOT NULL DEFAULT false,
  "user_confirm_status" varchar(20) NOT NULL DEFAULT 'not_required',
  "admin_review_status" varchar(20) NOT NULL DEFAULT 'not_required',
  "admin_reviewed_by" INT DEFAULT NULL REFERENCES "admin_user"("admin_user_id"),
  "admin_review_note" text DEFAULT NULL,
  "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL,
  "consumed_at" TIMESTAMP WITH TIME ZONE DEFAULT NULL,
  "created_at" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BOT_ACTION_PENDING_UUID_UNIQUE" UNIQUE ("uuid")
)`
  );

  await execute(
    connection,
    `CREATE INDEX IF NOT EXISTS "IDX_BOT_ACTION_PENDING_BOT" ON "bot_action_pending" ("bot_registration_id")`
  );

  await execute(
    connection,
    `CREATE OR REPLACE FUNCTION update_bot_action_pending_updated_at()
      RETURNS TRIGGER LANGUAGE PLPGSQL AS
      $$
      BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
      END;
      $$`
  );

  await execute(
    connection,
    `CREATE TRIGGER "UPDATE_BOT_ACTION_PENDING_UPDATED_AT"
      BEFORE UPDATE ON bot_action_pending
      FOR EACH ROW
      EXECUTE PROCEDURE update_bot_action_pending_updated_at()`
  );
};
