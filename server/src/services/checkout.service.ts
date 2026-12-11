import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { hasMysqlCode, pool, rows, withTransaction, write } from "../config/db.ts";
import { readInteger } from "../config/env.ts";
import { AppError } from "../middlewares/http.ts";
import { canonicalJson } from "../utils/canonical.ts";
import { calculateTotals } from "../utils/money.ts";
import type { CouponAmount } from "../utils/money.ts";
import { lockBuyer } from "./commerce.ts";
import { recordOrderEvent } from "./order-events.ts";
import type { Actor } from "./order-events.ts";

const expireMinutes = readInteger("ORDER_EXPIRE_MINUTES", 30, 1, 24 * 60);
// 报价签名密钥。生产环境应通过 CHECKOUT_QUOTE_SECRET 提供稳定值，使进程重启后
// 尚未过期的报价仍可校验；未提供时使用进程内随机密钥，重启后旧报价会被要求重算。
const quoteSigningSecret = process.env.CHECKOUT_QUOTE_SECRET?.trim() || randomBytes(32);

/** 报价有效期；读取环境变量的时机放在校验时，便于隔离测试注入过期场景。 */
function quoteTtlSeconds() {
  return readInteger("CHECKOUT_QUOTE_TTL_SECONDS", 10 * 60, 1, 24 * 60 * 60);
}

export type CheckoutInput =
  | {
      cartItemIds: number[];
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
      /** 本次购买的稳定提交标识；缺省时保持旧客户端语义（不去重）。 */
      submissionKey?: string;
      /** 最近一次成功试算的服务端签名凭据；缺省时兼容不发送凭据的旧客户端。 */
      quoteToken?: string;
    }
  | {
      skuId: number;
      quantity: number;
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
      submissionKey?: string;
      quoteToken?: string;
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
  specJson: unknown;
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
    FROM lm_addresses WHERE id = ? AND user_id = ?${reserve ? " FOR SHARE" : ""}`, [input.addressId, userId]);
  if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "收货地址不存在。");

  let selections: ResolvedSelection[];
  let cartPlaceholders = "";
  let cartIds: number[] = [];
  if ("cartItemIds" in input) {
    cartIds = input.cartItemIds;
    cartPlaceholders = cartIds.map(() => "?").join(", ");
    const rowsFound = await rows<CartSelection>(db, `SELECT id, sku_id AS skuId, quantity, selected FROM lm_cart_items
      WHERE user_id = ? AND id IN (${cartPlaceholders}) ORDER BY sku_id${reserve ? " FOR UPDATE" : ""}`, [userId, ...cartIds]);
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
      spec_json AS specJson, spec_summary AS specSummary, price_cents AS priceCents,
      cost_cents AS costCents, stock, is_active AS isActive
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

type CheckoutDetails = Awaited<ReturnType<typeof checkoutDetails>>;

/**
 * 报价指纹只取用户确认时能够感知的内容：商品名称、规格摘要与规格数据、件数、
 * 单价、地址正文、券和最终金额。购物袋行 id 不在其中——同一 SKU/件数即使购物袋行
 * 被重建，报价语义仍然一致；但商品改名、同 SKU 改规格、件数变化、地址正文变化或
 * 价格变化都会被识别。规格 JSON 先递归排序键，避免字段顺序调整造成误判。
 */
function quoteFingerprint(input: CheckoutInput, details: CheckoutDetails): string {
  const snapshot = {
    kind: "cartItemIds" in input ? "cart" : "direct",
    items: details.items
      .map((item) => ({
        skuId: item.id,
        productId: item.productId,
        title: item.title,
        specSummary: item.specSummary,
        spec: canonicalJson(item.specJson),
        quantity: item.quantity,
        priceCents: item.priceCents,
      }))
      .sort((left, right) => left.skuId - right.skuId),
    address: {
      recipientName: details.address.recipientName,
      phone: details.address.phone,
      province: details.address.province,
      city: details.address.city,
      district: details.address.district,
      detail: details.address.detail,
    },
    couponCode: details.coupon?.code ?? null,
    memberTier: details.memberTier,
    subtotalCents: details.totals.subtotalCents,
    couponDiscountCents: details.totals.couponDiscountCents,
    memberDiscountCents: details.totals.memberDiscountCents,
    shippingFeeCents: details.totals.shippingFeeCents,
    payableAmountCents: details.totals.payableAmountCents,
  };
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

function signQuoteToken(userId: number, fingerprint: string, issuedAt: number): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, uid: userId, iat: issuedAt, fp: fingerprint }))
    .toString("base64url");
  const signature = createHmac("sha256", quoteSigningSecret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function verifyQuoteToken(token: string, userId: number): string {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) {
    throw new AppError(409, "QUOTE_INVALID", "试算凭据无效，请重新试算后再提交。");
  }
  const expected = createHmac("sha256", quoteSigningSecret).update(payload).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "base64url");
  } catch {
    throw new AppError(409, "QUOTE_INVALID", "试算凭据无效，请重新试算后再提交。");
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    throw new AppError(409, "QUOTE_INVALID", "试算凭据无效，请重新试算后再提交。");
  }
  let parsed: { v?: unknown; uid?: unknown; iat?: unknown; fp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof parsed;
  } catch {
    throw new AppError(409, "QUOTE_INVALID", "试算凭据无效，请重新试算后再提交。");
  }
  if (
    parsed.v !== 1 ||
    parsed.uid !== userId ||
    typeof parsed.fp !== "string" ||
    !/^[a-f0-9]{64}$/.test(parsed.fp) ||
    !Number.isSafeInteger(parsed.iat)
  ) {
    throw new AppError(409, "QUOTE_INVALID", "试算凭据无效，请重新试算后再提交。");
  }
  const issuedAt = parsed.iat as number;
  const now = Date.now();
  if (issuedAt > now + 60_000 || now - issuedAt > quoteTtlSeconds() * 1000) {
    throw new AppError(409, "QUOTE_EXPIRED", "本次报价已过期，请重新试算并确认最新金额后再提交。");
  }
  return parsed.fp;
}

export async function previewOrder(userId: number, input: CheckoutInput) {
  const details = await withTransaction(
    (db) => checkoutDetails(db, userId, input, false));
  const { items, totals, address, coupon, memberTier } = details;
  const issuedAt = Date.now();
  const quoteToken = signQuoteToken(userId, quoteFingerprint(input, details), issuedAt);
  return { ...totals, address, couponCode: coupon?.code ?? null, memberTier,
    quoteToken,
    // 与签名中的 iat 使用同一时刻，前端可据此在过期前重新试算。
    quoteExpiresAt: new Date(issuedAt + quoteTtlSeconds() * 1000).toISOString(),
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
      const details = await checkoutDetails(db, userId, input, true);
      // 在创建订单的同一事务内，把用户确认过的报价与当前重算结果比对。
      // 命中已创建的原提交时会在上面直接返回，因此原订单不会受后续价格/地址变化影响。
      if (input.quoteToken) {
        const quotedFingerprint = verifyQuoteToken(input.quoteToken, userId);
        if (quotedFingerprint !== quoteFingerprint(input, details)) {
          throw new AppError(
            409,
            "QUOTE_CHANGED",
            "商品名称、规格、件数、收货地址、价格或优惠已发生变化，请核对最新试算结果后再次确认提交。",
          );
        }
      }
      const { items, totals, address, coupon, cartIds, cartPlaceholders } = details;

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

/**
 * 只读查询某次提交标识对应的订单。查询只使用当前登录用户，未知标识与属于其他账户的
 * 标识返回完全相同的无记录结果；不触发库存、优惠券、地址或购物袋校验。
 */
export async function getSubmissionStatus(userId: number, submissionKey: string) {
  const [submission] = await rows<{
    orderNo: string;
    status: string;
    createdAt: Date;
    expiresAt: Date;
  }>(pool, `SELECT s.order_no AS orderNo, o.status, o.created_at AS createdAt, o.expires_at AS expiresAt
    FROM lm_order_submissions s JOIN lm_orders o ON o.id = s.order_id AND o.user_id = s.user_id
    WHERE s.user_id = ? AND s.submission_key = ? LIMIT 1`, [userId, submissionKey]);
  return submission
    ? { found: true as const, ...submission }
    : { found: false as const };
}
