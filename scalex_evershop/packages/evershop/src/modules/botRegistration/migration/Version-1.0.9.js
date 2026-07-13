import { execute } from '@evershop/postgres-query-builder';

// checkout.place_order now always requires shopper (user_confirm) sign-off
// regardless of value — this threshold's job shifts to gating the
// independent admin_review flag instead of "skip confirmation below this".
export default async (connection) => {
  await execute(
    connection,
    `ALTER TABLE "bot_policy"
       RENAME COLUMN "auto_approve_cart_value_limit" TO "admin_review_cart_value_threshold"`
  );
};
