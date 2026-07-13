import { execute, insertOnUpdate } from '@evershop/postgres-query-builder';
import { POLICY_PRESETS } from '../lib/actionCatalog.js';

export default async (connection) => {
  await execute(
    connection,
    `CREATE TABLE IF NOT EXISTS "bot_policy" (
  "bot_policy_id" INT GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1) PRIMARY KEY,
  "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" varchar(128) NOT NULL,
  "description" text DEFAULT NULL,
  "is_system" boolean NOT NULL DEFAULT false,
  "max_requests_per_minute" int NOT NULL DEFAULT 30,
  "max_cart_value" numeric(12,2) DEFAULT NULL,
  "auto_approve_cart_value_limit" numeric(12,2) DEFAULT NULL,
  "allowed_category_ids" jsonb NOT NULL DEFAULT '[]',
  "created_at" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BOT_POLICY_UUID_UNIQUE" UNIQUE ("uuid"),
  CONSTRAINT "BOT_POLICY_NAME_UNIQUE" UNIQUE ("name")
)`
  );

  await execute(
    connection,
    `CREATE TABLE IF NOT EXISTS "bot_policy_action" (
  "bot_policy_id" INT NOT NULL REFERENCES "bot_policy"("bot_policy_id") ON DELETE CASCADE,
  "action_code" varchar(64) NOT NULL REFERENCES "bot_action"("action_code"),
  PRIMARY KEY ("bot_policy_id", "action_code")
)`
  );

  await execute(
    connection,
    `CREATE OR REPLACE FUNCTION update_bot_policy_updated_at()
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
    `CREATE TRIGGER "UPDATE_BOT_POLICY_UPDATED_AT"
      BEFORE UPDATE ON bot_policy
      FOR EACH ROW
      EXECUTE PROCEDURE update_bot_policy_updated_at()`
  );

  for (const preset of POLICY_PRESETS) {
    const policy = await insertOnUpdate('bot_policy', ['name'])
      .given({
        name: preset.name,
        description: preset.description,
        is_system: true,
        max_requests_per_minute: preset.maxRequestsPerMinute,
        max_cart_value: preset.maxCartValue,
        auto_approve_cart_value_limit: preset.adminReviewCartValueThreshold,
        allowed_category_ids: JSON.stringify(preset.allowedCategoryIds)
      })
      .execute(connection);

    for (const actionCode of preset.actionCodes) {
      await insertOnUpdate('bot_policy_action', ['bot_policy_id', 'action_code'])
        .given({
          bot_policy_id: policy.bot_policy_id,
          action_code: actionCode
        })
        .execute(connection);
    }
  }
};
