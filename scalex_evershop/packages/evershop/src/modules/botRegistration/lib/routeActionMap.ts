/**
 * Maps a route's stable id (its folder name, available on
 * `request.currentRoute.id` for every matched route) to the taxonomy action
 * it represents. Enforced identically from both the page-region hook
 * (botGate.ts) and the api-region hook (enforceBotAuthorization.ts).
 *
 * Not every taxonomy action has an entry here:
 * - `browse.filters` has no distinct route — it's query params on
 *   `categoryView`/`catalogSearch`, already covered by those two entries.
 * - `cart.view` and `account.read_orders` are GraphQL fields (`myCart`,
 *   `currentCustomer.orders`) resolved through the single public /graphql
 *   endpoint, not distinct routes — route-level middleware can't
 *   distinguish them from any other page's own data fetch. Deferred;
 *   would need GraphQL resolver-level wrapping.
 * - `account.manage_wishlist` has no route — EverShop core has no
 *   wishlist feature at all.
 */
export const ROUTE_ACTION_MAP: Record<string, string> = {
  // Discovery
  categoryView: 'browse.catalog',
  productView: 'browse.product_detail',
  catalogSearch: 'browse.search',

  // Cart
  createCart: 'cart.create',
  addMineCartItem: 'cart.add_item',
  addCartItem: 'cart.add_item',
  updateMineCartItemQty: 'cart.update_item',
  updateCartItemQty: 'cart.update_item',
  removeMineCartItem: 'cart.remove_item',
  removeCartItem: 'cart.remove_item',

  // Checkout — pre-payment steps
  checkout: 'checkout.initiate', // GET /checkout page
  addCartAddress: 'checkout.initiate',
  addCartContactInfo: 'checkout.initiate',
  addCartShippingMethod: 'checkout.initiate',
  addCartPaymentMethod: 'checkout.initiate',
  addShippingNote: 'checkout.initiate',

  // Checkout — coupons
  couponApply: 'checkout.apply_coupon',
  couponRemove: 'checkout.apply_coupon',

  // Checkout — order placement (both endpoints actually create an order)
  cartCheckout: 'checkout.place_order', // used by the bundled UI / COD / Stripe / PayPal
  createOrder: 'checkout.place_order' // wired, unused by bundled UI, relevant for a decoupled bot client
};

export function resolveActionForRoute(routeId: string | undefined): string | null {
  if (!routeId) return null;
  return ROUTE_ACTION_MAP[routeId] ?? null;
}
