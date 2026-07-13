import { select } from '@evershop/postgres-query-builder';
import { pool } from '../../../lib/postgres/connection.js';

export interface RequestFacts {
  cartValue?: number;
  categoryIds?: number[];
}

async function loadCartFacts(cartUuid: string | undefined): Promise<RequestFacts> {
  if (!cartUuid) return {};
  const cart = await select()
    .from('cart')
    .where('uuid', '=', cartUuid)
    .load(pool);
  if (!cart) return {};

  const items = await select()
    .from('cart_item')
    .where('cart_id', '=', cart.cart_id)
    .execute(pool);

  const rawProductIds: number[] = items.map((i: { product_id: number }) => i.product_id);
  const productIds: number[] = Array.from(new Set<number>(rawProductIds));
  let categoryIds: number[] = [];
  if (productIds.length > 0) {
    const products = await select()
      .from('product')
      .where('product_id', 'IN', productIds)
      .execute(pool);
    const rawCategoryIds: (number | null)[] = products.map(
      (p: { category_id: number | null }) => p.category_id
    );
    categoryIds = Array.from(
      new Set<number>(rawCategoryIds.filter((id): id is number => id !== null))
    );
  }

  return { cartValue: Number(cart.grand_total ?? cart.sub_total ?? 0), categoryIds };
}

async function loadCategoryFactFromUuid(categoryUuid: string | undefined): Promise<RequestFacts> {
  if (!categoryUuid) return {};
  const category = await select()
    .from('category')
    .where('uuid', '=', categoryUuid)
    .load(pool);
  return category ? { categoryIds: [category.category_id] } : {};
}

async function loadProductFactFromUuid(productUuid: string | undefined): Promise<RequestFacts> {
  if (!productUuid) return {};
  const product = await select()
    .from('product')
    .where('uuid', '=', productUuid)
    .load(pool);
  return product && product.category_id !== null
    ? { categoryIds: [product.category_id] }
    : {};
}

/**
 * The one EverShop-specific adapter: turns a real request into the
 * normalized facts the evaluator pipeline needs (cart value, category ids).
 * A future port to another commerce platform only touches this file.
 *
 * Known simplification: the "mine"-scoped cart routes (addMineCartItem,
 * updateMineCartItemQty, removeMineCartItem) resolve carts by session
 * cookie, which most stateless bot clients won't carry — for those,
 * cartValue/categoryIds come back empty rather than erroring, and the
 * evaluator pipeline's value/category checks simply pass through (a
 * well-behaved bot client should prefer the cart_id-scoped endpoints).
 */
export async function extractFacts(
  actionCode: string,
  request: { params?: Record<string, string>; body?: Record<string, unknown> }
): Promise<RequestFacts> {
  const params = request.params ?? {};
  const body = (request.body ?? {}) as Record<string, unknown>;

  switch (actionCode) {
    case 'browse.catalog':
      return loadCategoryFactFromUuid(params.uuid);
    case 'browse.product_detail':
      return loadProductFactFromUuid(params.uuid);
    case 'cart.create':
    case 'browse.search':
      return {};
    case 'cart.add_item':
    case 'cart.update_item':
    case 'cart.remove_item':
    case 'checkout.initiate':
    case 'checkout.apply_coupon':
      return loadCartFacts(params.cart_id);
    case 'checkout.place_order':
      return loadCartFacts(params.cart_id ?? (body.cart_id as string | undefined));
    default:
      return {};
  }
}
