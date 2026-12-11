import { createHash, randomBytes } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { hasMysqlCode, rows, withTransaction, write } from "../config/db.ts";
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
      /** 本次购买的稳定提交标识；缺省时保持旧客户端语义（不去重）。 */
      submissionKey?: string;
    }
  | {
      skuId: number;
      quantity: number;
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
      submissionKey?: string;
    };

/** 请求指纹只由影响订单归属与金额的字段构成，购物袋条目顺序不影响语义。 */
function requestFingerprint(input: CheckoutInput): string {
  const couponCode = input.couponCode?.trim().toUpperCase() || null;
  const buyerRemark = input.buyerRemark?.trim() || null;
  const canonical =
    "cartItemIds" in input
      ? {
          kind: "cart",
          cartItemIds: [...input.cartItemIds].sort((a, b) => a - b),
          addressId: input.addressId,
          couponCode,
          buyerRemark,
        }
      : {
          kind: "direct",
          skuId: input.skuId,
          quantity: input.quantity,
          addressId: input.addressId,
          couponCode,
          buyerRemark,
        };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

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
    if (!coupon) {
      throw new AppError(409, "COUPON_UNAVAILABLE", "优惠券已失效或名额已用完。");
    }
    if (subtotal < coupon.minOrderCents) {
      throw new AppError(409, "COUPON_MIN_ORDER", "订单金额未达到优惠券使用门槛。");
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

interface CreatedOrder {
  id: number;
  orderNo: string;
  status: string;
  expiresAt: Date;
  createdAt: Date;
  subtotalCents: number;
  couponDiscountCents: number;
  memberDiscountCents: number;
  shippingFeeCents: number;
  payableAmountCents: number;
  couponCode: string | null;
  idempotentReplay?: boolean;
}

/**
 * 先识别已完成的原请求：命中后直接返回原订单（当前状态），不再走库存、券、
 * 地址或购物袋校验——原订单可能已耗尽最后一件库存/最后一张券或删掉购物袋条目。
 */
async function findSubmission(
  db: PoolConnection,
  userId: number,
  submissionKey: string,
  fingerprint: string,
): Promise<CreatedOrder | undefined> {
  const [submission] = await rows<{ fingerprint: string; orderId: number }>(
    db,
    `SELECT request_fingerprint AS fingerprint, order_id AS orderId
     FROM lm_order_submissions WHERE user_id = ? AND submission_key = ? FOR UPDATE`,
    [userId, submissionKey],
  );
  if (!submission) return undefined;
  if (submission.fingerprint !== fingerprint) {
    throw new AppError(
      409,
      "SUBMISSION_CONFLICT",
      "这次提交已用于一笔内容不同的订单（商品、件数、地址、优惠券或购买方式不同），请重新试算后重新下单。",
    );
  }
  const [order] = await rows<CreatedOrder>(
    db,
    `SELECT id, order_no AS orderNo, status, expires_at AS expiresAt, created_at AS createdAt,
       subtotal_cents AS subtotalCents, coupon_discount_cents AS couponDiscountCents,
       member_discount_cents AS memberDiscountCents, shipping_fee_cents AS shippingFeeCents,
       payable_amount_cents AS payableAmountCents, coupon_code AS couponCode
     FROM lm_orders WHERE id = ? AND user_id = ? FOR UPDATE`,
    [submission.orderId, userId],
  );
  if (!order) throw new AppError(409, "SUBMISSION_CONFLICT", "这次提交关联的订单已不存在，请重新试算后重新下单。");
  return { ...order, idempotentReplay: true };
}

export async function createOrder(userId: number, input: CheckoutInput, actor: Actor): Promise<CreatedOrder> {
  const submissionKey = input.submissionKey?.trim() || undefined;
  const fingerprint = submissionKey ? requestFingerprint(input) : undefined;
  try {
    return await withTransaction(async (db) => {
      // 同一用户先锁定买家行再查提交记录，使并发重发串行化；数据库唯一约束再兜底。
      if (submissionKey && fingerprint) {
        await lockBuyer(db, userId);
        const existing = await findSubmission(db, userId, submissionKey, fingerprint);
        if (existing) return existing;
      }
      const { items, totals, address, coupon, cartIds, cartPlaceholders } =
        await checkoutDetails(db, userId, input, true);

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
      // 指纹、订单关联与本次副作用同事务落库；并发重发触发唯一约束时整单回滚，
      // 再由外层捕获后返回已提交的原订单。
      if (submissionKey && fingerprint) {
        await write(db, `INSERT INTO lm_order_submissions
          (user_id, submission_key, request_fingerprint, order_id, order_no) VALUES (?, ?, ?, ?, ?)`,
        [userId, submissionKey, fingerprint, orderId, orderNo]);
      }
      const [saved] = await rows<{ expiresAt: Date; createdAt: Date }>(db,
        "SELECT expires_at AS expiresAt, created_at AS createdAt FROM lm_orders WHERE id = ?", [orderId]);
      return { id: orderId, orderNo, status: "PENDING_PAYMENT", ...saved, ...totals, couponCode: coupon?.code ?? null };
    });
  } catch (error) {
    if (submissionKey && fingerprint && hasMysqlCode(error, "ER_DUP_ENTRY")) {
      return withTransaction(async (db) => {
        await lockBuyer(db, userId);
        const existing = await findSubmission(db, userId, submissionKey, fingerprint);
        if (!existing) throw error;
        return existing;
      });
    }
    throw error;
  }
}
