import { execute } from '@evershop/postgres-query-builder';

// Replaces the free-form requested_permissions/intended_actions arrays with
// structured business-intake columns (§3 of the authorization design), and
// links each bot to a bot_policy (§2) instead of storing per-bot grants.
export default async (connection) => {
  await execute(
    connection,
    `ALTER TABLE "bot_registration"
       ADD COLUMN IF NOT EXISTS "bot_type" varchar(64) DEFAULT NULL,
       ADD COLUMN IF NOT EXISTS "requested_categories" jsonb NOT NULL DEFAULT '[]',
       ADD COLUMN IF NOT EXISTS "requested_requests_per_minute" int DEFAULT NULL,
       ADD COLUMN IF NOT EXISTS "requested_avg_cart_value" numeric(12,2) DEFAULT NULL,
       ADD COLUMN IF NOT EXISTS "requested_autonomy" varchar(32) DEFAULT NULL,
       ADD COLUMN IF NOT EXISTS "requested_category_ids" jsonb NOT NULL DEFAULT '[]',
       ADD COLUMN IF NOT EXISTS "policy_id" INT DEFAULT NULL REFERENCES "bot_policy"("bot_policy_id"),
       ADD COLUMN IF NOT EXISTS "access_expires_at" timestamptz DEFAULT NULL`
  );

  await execute(
    connection,
    `ALTER TABLE "bot_registration"
       DROP COLUMN IF EXISTS "requested_permissions",
       DROP COLUMN IF EXISTS "intended_actions"`
  );
};
