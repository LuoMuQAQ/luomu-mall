import { randomBytes } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { rows, withTransaction, write } from "../config/db.ts";
import { readInteger } from "../config/env.ts";
import { AppError } from "../middlewares/http.ts";
import { calculateTotals } from "../utils/money.ts";
import type { CouponAmount } from "../utils/money.ts";
import { lockBuyer } from "./commerce.ts";
import { recordOrderEvent } from "./order-events.ts";
import type { Actor } from "./order-events.ts";

const expireMinutes = readInteger("ORDER_EXPIRE_MINUTES", 30, 1, 24 * 60);

export type CheckoutInput =
  | {
      cartItemIds: number[];
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
    }
  | {
      skuId: number;
      quantity: number;
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
    };

interface CartSelection {
  id: number;
  skuId: number;
  quantity: number;
  selected: number;
}
interface ResolvedSelection {
  cartItemId: number | null;
  skuId: number;
  quantity: number;
}
interface Sku {
  id: number;
  productId: number;
  skuCode: string;
  specSummary: string;
  priceCents: number;
  costCents: number;
  stock: number;
  isActive: number;
}
interface Product {
  title: string;
  coverUrl: string | null;
}
interface Coupon extends CouponAmount {
  id: number;
  code: string;
}

async function checkoutDetails(db: PoolConnection, userId: number, input: CheckoutInput, reserve: boolean) {
  const buyer = await lockBuyer(db, userId);
  const [address] = await rows<Record<string, string>>(db, `SELECT recipient_name AS recipientName, phone, province, city, district, detail
    FROM lm_addresses WHERE id = ? AND user_id = ?`, [input.addressId, userId]);
  if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "收货地址不存在。");

  let selections: ResolvedSelection[];
  let cartPlaceholders = "";
  let cartIds: number[] = [];
  if ("cartItemIds" in input) {
    cartIds = input.cartItemIds;
    cartPlaceholders = cartIds.map(() => "?").join(", ");
    const rowsFound = await rows<CartSelection>(db, `SELECT id, sku_id AS skuId, quantity, selected FROM lm_cart_items
      WHERE user_id = ? AND id IN (${cartPlaceholders}) ORDER BY sku_id`, [userId, ...cartIds]);
    if (rowsFound.length !== cartIds.length || rowsFound.some((item) => !item.selected)) {
      throw new AppError(409, "CART_CHANGED", "购物车商品已变更，请重新选择结算商品。");
    }
    selections = rowsFound.map((row) => ({ cartItemId: row.id, skuId: row.skuId, quantity: row.quantity }));
  } else {
    selections = [{ cartItemId: null, skuId: input.skuId, quantity: input.quantity }];
  }

  const items: (Sku & Product & { cartItemId: number | null; quantity: number; subtotalCents: number })[] = [];
  for (const selection of selections) {
    const [sku] = await rows<Sku>(db, `SELECT id, product_id AS productId, sku_code AS skuCode,
      spec_summary AS specSummary, price_cents AS priceCents, cost_cents AS costCents, stock, is_active AS isActive
      FROM lm_product_skus WHERE id = ?${reserve ? " FOR UPDATE" : ""}`, [selection.skuId]);
    const [product] = sku?.isActive ? await rows<Product>(db, `SELECT p.title, p.cover_url AS coverUrl FROM lm_products p
      JOIN lm_categories c ON c.id = p.category_id LEFT JOIN lm_categories parent ON parent.id = c.parent_id
      WHERE p.id = ? AND p.status = 'ON_SALE' AND p.deleted_at IS NULL AND c.is_active
      AND (parent.id IS NULL OR parent.is_active)${reserve ? " FOR SHARE OF p" : ""}`, [sku.productId]) : [];
    if (!sku || !product || sku.stock < selection.quantity) {
      throw new AppError(409, "STOCK_INSUFFICIENT", "部分商品库存不足或已下架。");
    }
    items.push({ ...sku, ...product, cartItemId: selection.cartItemId, quantity: selection.quantity,
      subtotalCents: sku.priceCents * selection.quantity });
  }

  const subtotal = items.reduce((total, item) => total + item.subtotalCents, 0);
  let coupon: Coupon | undefined;
  if (input.couponCode) {
    [coupon] = await rows<Coupon>(db, `SELECT id, code, discount_type AS discountType, discount_value AS discountValue,
      min_order_cents AS minOrderCents, max_discount_cents AS maxDiscountCents FROM lm_coupons
      WHERE code = ? AND is_active AND starts_at <= NOW() AND ends_at > NOW()
      AND (total_quota IS NULL OR used_count < total_quota)${reserve ? " FOR UPDATE" : ""}`, [input.couponCode]);
    if (!coupon || subtotal < coupon.minOrderCents) {
      throw new AppError(409, "COUPON_UNAVAILABLE", "优惠券已失效、用完或未达到使用金额。");
    }
  }
  return { items, totals: calculateTotals(subtotal, buyer.memberTier, coupon), address, coupon, memberTier: buyer.memberTier, cartIds, cartPlaceholders };
}

export async function previewOrder(userId: number, input: CheckoutInput) {
  const { items, totals, address, coupon, memberTier } = await withTransaction(
    (db) => checkoutDetails(db, userId, input, false));
  return { ...totals, address, couponCode: coupon?.code ?? null, memberTier,
    items: items.map(({ cartItemId, id, productId, title, coverUrl, specSummary, priceCents, quantity, subtotalCents }) =>
      ({ cartItemId, skuId: id, productId, title, coverUrl, specSummary, priceCents, quantity, subtotalCents })) };
}

export async function createOrder(userId: number, input: CheckoutInput, actor: Actor) {
  return withTransaction(async (db) => {
    const { items, totals, address, coupon, cartIds, cartPlaceholders } = await checkoutDetails(db, userId, input, true);

    for (const item of items) {
      const result = await write(db, "UPDATE lm_product_skus SET stock = stock - ? WHERE id = ? AND stock >= ?",
        [item.quantity, item.id, item.quantity]);
      if (result.affectedRows !== 1) throw new AppError(409, "STOCK_INSUFFICIENT", "商品库存不足。");
    }
    if (coupon) {
      const result = await write(db, `UPDATE lm_coupons SET used_count = used_count + 1
        WHERE id = ? AND is_active AND starts_at <= NOW() AND ends_at > NOW()
        AND (total_quota IS NULL OR used_count < total_quota)`, [coupon.id]);
      if (result.affectedRows !== 1) throw new AppError(409, "COUPON_UNAVAILABLE", "优惠券已失效或用完。");
    }

    const orderNo = "LM" + randomBytes(12).toString("hex").toUpperCase();
    const inserted = await write(db, `INSERT INTO lm_orders
      (order_no, user_id, subtotal_cents, coupon_discount_cents, member_discount_cents, shipping_fee_cents,
       payable_amount_cents, coupon_id, coupon_code, address_snapshot_json, buyer_remark, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [orderNo, userId, totals.subtotalCents, totals.couponDiscountCents, totals.memberDiscountCents,
      totals.shippingFeeCents, totals.payableAmountCents, coupon?.id ?? null, coupon?.code ?? null,
      JSON.stringify(address), input.buyerRemark ?? null, expireMinutes]);
    const orderId = inserted.insertId;
    for (const item of items) {
      await write(db, `INSERT INTO lm_order_items
        (order_id, product_id, sku_id, product_title, sku_code, spec_summary, image_url, unit_price_cents,
         unit_cost_cents, quantity, subtotal_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderId, item.productId, item.id, item.title, item.skuCode, item.specSummary, item.coverUrl,
        item.priceCents, item.costCents, item.quantity, item.subtotalCents]);
    }
    if (cartIds.length > 0) {
      await write(db, `DELETE FROM lm_cart_items WHERE user_id = ? AND id IN (${cartPlaceholders})`, [userId, ...cartIds]);
    }
    await recordOrderEvent(db, { id: orderId, userId, ...totals }, null, "PENDING_PAYMENT", actor, "提交订单");
    const [saved] = await rows<{ expiresAt: Date; createdAt: Date }>(db,
      "SELECT expires_at AS expiresAt, created_at AS createdAt FROM lm_orders WHERE id = ?", [orderId]);
    return { id: orderId, orderNo, status: "PENDING_PAYMENT", ...saved, ...totals, couponCode: coupon?.code ?? null };
  });
}
