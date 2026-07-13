export type ActionCategory = 'discovery' | 'cart' | 'checkout' | 'account';

// Fixed business-context enum captured at registration (§3 of the
// authorization design) — shared between the public form and server-side
// validation so they can't drift.
export const BOT_TYPES: string[] = [
  'AI Shopping Assistant',
  'Price/Catalog Monitoring',
  'Marketplace/Reseller Integration',
  'Partner/Internal System',
  'Other'
];

export const AUTONOMY_OPTIONS: { value: string; label: string }[] = [
  { value: 'autonomous', label: 'Our system completes checkout fully autonomously' },
  { value: 'human_in_loop', label: 'A human on our side confirms before we call checkout' }
];

export interface BotActionDefinition {
  actionCode: string;
  category: ActionCategory;
  label: string;
  riskLevel: 'low' | 'medium' | 'high';
  sortOrder: number;
}

export const ACTION_CATEGORIES: { value: ActionCategory; label: string }[] = [
  { value: 'discovery', label: 'Browse & Discover' },
  { value: 'cart', label: 'Cart Management' },
  { value: 'checkout', label: 'Checkout' },
  { value: 'account', label: 'Account & Orders' }
];

export const ACTION_CATALOG: BotActionDefinition[] = [
  {
    actionCode: 'browse.catalog',
    category: 'discovery',
    label: 'Browse product listing / category pages',
    riskLevel: 'low',
    sortOrder: 10
  },
  {
    actionCode: 'browse.product_detail',
    category: 'discovery',
    label: 'View a single product (price, variants, availability)',
    riskLevel: 'low',
    sortOrder: 20
  },
  {
    actionCode: 'browse.search',
    category: 'discovery',
    label: 'Run search queries',
    riskLevel: 'low',
    sortOrder: 30
  },
  {
    actionCode: 'browse.filters',
    category: 'discovery',
    label: 'Apply attribute/price filters on listing pages',
    riskLevel: 'low',
    sortOrder: 40
  },
  {
    actionCode: 'cart.create',
    category: 'cart',
    label: 'Create a new cart',
    riskLevel: 'medium',
    sortOrder: 50
  },
  {
    actionCode: 'cart.add_item',
    category: 'cart',
    label: 'Add product/variant to cart',
    riskLevel: 'medium',
    sortOrder: 60
  },
  {
    actionCode: 'cart.update_item',
    category: 'cart',
    label: 'Change quantity/variant of a cart item',
    riskLevel: 'medium',
    sortOrder: 70
  },
  {
    actionCode: 'cart.remove_item',
    category: 'cart',
    label: 'Remove an item from cart',
    riskLevel: 'medium',
    sortOrder: 80
  },
  {
    actionCode: 'cart.view',
    category: 'cart',
    label: 'Read cart contents',
    riskLevel: 'low',
    sortOrder: 90
  },
  {
    actionCode: 'checkout.initiate',
    category: 'checkout',
    label: 'Start checkout (shipping/billing entry)',
    riskLevel: 'high',
    sortOrder: 100
  },
  {
    actionCode: 'checkout.apply_coupon',
    category: 'checkout',
    label: 'Apply a discount code',
    riskLevel: 'medium',
    sortOrder: 110
  },
  {
    actionCode: 'checkout.place_order',
    category: 'checkout',
    label: 'Finalize order / payment handoff',
    riskLevel: 'high',
    sortOrder: 120
  },
  {
    actionCode: 'account.read_orders',
    category: 'account',
    label: 'View own order status/history',
    riskLevel: 'low',
    sortOrder: 130
  },
  {
    actionCode: 'account.manage_wishlist',
    category: 'account',
    label: 'Wishlist add/remove',
    riskLevel: 'low',
    sortOrder: 140
  }
];

export function actionCodesForCategories(categories: string[]): string[] {
  return ACTION_CATALOG.filter((action) => categories.includes(action.category)).map(
    (action) => action.actionCode
  );
}

function actionCodesOf(category: ActionCategory): string[] {
  return ACTION_CATALOG.filter((action) => action.category === category).map(
    (action) => action.actionCode
  );
}

export interface PolicyPreset {
  name: string;
  description: string;
  isSystem: true;
  maxRequestsPerMinute: number;
  maxCartValue: number | null;
  adminReviewCartValueThreshold: number | null;
  allowedCategoryIds: number[];
  actionCodes: string[];
}

const discoveryActions = actionCodesOf('discovery');
const cartActions = actionCodesOf('cart');
const checkoutActions = actionCodesOf('checkout');

// Seeded into `bot_policy` / `bot_policy_action` by Version-1.0.5.js — the
// three common trust tiers most bots will fit without needing a custom policy.
export const POLICY_PRESETS: PolicyPreset[] = [
  {
    name: 'Discovery Only',
    description:
      'Read-only browsing and search — no cart or checkout access.',
    isSystem: true,
    maxRequestsPerMinute: 60,
    maxCartValue: null,
    adminReviewCartValueThreshold: null,
    allowedCategoryIds: [],
    actionCodes: [...discoveryActions, 'account.read_orders']
  },
  {
    name: 'Cart Builder',
    description:
      'Can browse and build a cart, but cannot complete checkout.',
    isSystem: true,
    maxRequestsPerMinute: 30,
    maxCartValue: 500,
    adminReviewCartValueThreshold: null,
    allowedCategoryIds: [],
    actionCodes: [...discoveryActions, ...cartActions]
  },
  {
    name: 'Full Commerce Agent',
    description:
      'Full shopping flow including checkout. Every order needs shopper confirmation; orders over $200 also need admin review; above $2000 is blocked outright.',
    isSystem: true,
    maxRequestsPerMinute: 15,
    maxCartValue: 2000,
    adminReviewCartValueThreshold: 200,
    allowedCategoryIds: [],
    actionCodes: [...discoveryActions, ...cartActions, ...checkoutActions]
  }
];
