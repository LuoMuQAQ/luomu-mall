import type { PoolConnection } from "mysql2/promise";
import { pool, rows, withTransaction, write } from "../config/db.ts";
import type { SqlValue } from "../config/db.ts";
import { AppError, pageResult } from "../middlewares/http.ts";
import { memberTierFor } from "../utils/money.ts";
import { snapshotOrderCategories } from "./categorySnapshot.service.ts";
import { contains } from "./commerce.ts";
import { deliverAfterCommit, recordOrderEmail } from "./email.service.ts";
import { recordOrderEvent } from "./order-events.ts";
import type { Actor, OrderStatus } from "./order-events.ts";
import { dateBounds } from "./report.service.ts";

const orderFields = `o.id, o.order_no AS orderNo, o.user_id AS userId, o.status,
  o.subtotal_cents AS subtotalCents, o.coupon_discount_cents AS couponDiscountCents,
  o.member_discount_cents AS memberDiscountCents, o.shipping_fee_cents AS shippingFeeCents,
  o.payable_amount_cents AS payableAmountCents, o.coupon_code AS couponCode,
  o.expires_at AS expiresAt, o.created_at AS createdAt, o.paid_at AS paidAt, o.shipped_at AS shippedAt,
  o.completed_at AS completedAt, o.cancelled_at AS cancelledAt`;

type OrderScope = { userId: number } | { orderId: number } | undefined;
interface OrderRow {
  id: number;
  userId: number;
  status: OrderStatus;
  payableAmountCents: number;
  couponId: number | null;
  expired: number;
  shippingCarrier: string | null;
  trackingNo: string | null;
}

function orderMissing() {
  return new AppError(404, "ORDER_NOT_FOUND", "订单不存在。");
}

function stateConflict() {
  return new AppError(409, "ORDER_STATE_CONFLICT", "订单当前状态不允许此操作。");
}

type OrderFilter = { status?: OrderStatus; keyword?: string; from?: string; to?: string };

export function orderCriteria(query: OrderFilter, userId?: number) {
  const filters = ["1 = 1"];
  const args: (string | number | Date)[] = [];
  if (userId !== undefined) {
    filters.push("o.user_id = ?");
    args.push(userId);
  }
  if (query.status) {
    filters.push("o.status = ?");
    args.push(query.status);
  }
  if (query.keyword) {
    filters.push(`(o.order_no LIKE ? ESCAPE '!' OR EXISTS(SELECT 1 FROM lm_order_items i
      WHERE i.order_id = o.id AND i.product_title LIKE ? ESCAPE '!'))`);
    args.push(contains(query.keyword), contains(query.keyword));
  }
  const { lower, upper } = dateBounds(query);
  if (lower) { filters.push("o.created_at >= ?"); args.push(lower); }
  if (upper) { filters.push("o.created_at < ?"); args.push(upper); }
  return { where: filters.join(" AND "), args };
}

export async function listOrders(query: OrderFilter & { page: number; pageSize: number }, userId?: number) {
  const { where, args } = orderCriteria(query, userId);
  const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total FROM lm_orders o WHERE ${where}`, args);
  const items = await rows(pool, `SELECT ${orderFields},
    (SELECT SUM(i.quantity) FROM lm_order_items i WHERE i.order_id = o.id) AS itemCount,
    (SELECT i.product_title FROM lm_order_items i WHERE i.order_id = o.id ORDER BY i.id LIMIT 1) AS firstProductTitle
    FROM lm_orders o WHERE ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`,
  [...args, query.pageSize, (query.page - 1) * query.pageSize]);
  return pageResult(items, count.total, query.page, query.pageSize);
}

export async function getOrder(orderNo: string, userId?: number) {
  return withTransaction(async (db) => {
    const [order] = await rows<{ id: number }>(db, `SELECT ${orderFields},
      o.address_snapshot_json AS address, o.buyer_remark AS buyerRemark, o.payment_method AS paymentMethod,
      o.payment_txn_no AS paymentTxnNo, o.shipping_carrier AS shippingCarrier, o.tracking_no AS trackingNo,
      o.cancel_reason AS cancelReason FROM lm_orders o WHERE o.order_no = ?${userId === undefined ? "" : " AND o.user_id = ?"}`,
    userId === undefined ? [orderNo] : [orderNo, userId]);
    if (!order) throw orderMissing();
    const items = await rows(db, `SELECT id, product_id AS productId, sku_id AS skuId, product_title AS title,
      sku_code AS skuCode, spec_summary AS specSummary, image_url AS imageUrl, unit_price_cents AS unitPriceCents,
      quantity, subtotal_cents AS subtotalCents, is_reviewed AS isReviewed
      FROM lm_order_items WHERE order_id = ? ORDER BY id`, [order.id]);
    const events = await rows(db, `SELECT from_status AS fromStatus, to_status AS toStatus,
      operator_role AS operatorRole, remark, created_at AS createdAt FROM lm_order_events WHERE order_id = ?
      ORDER BY created_at, id`, [order.id]);
    const emails = await rows(db, `SELECT email_type AS type, subject, status, sent_at AS sentAt, created_at AS createdAt
      FROM lm_email_outbox WHERE order_id = ? ORDER BY created_at, id`, [order.id]);
    return { ...order, items, events, emails };
  });
}

export async function getOrderMessage(orderNo: string, userId: number, type: string) {
  const [email] = await rows(pool, `SELECT e.email_type AS type, e.subject, e.html_body AS html, e.status,
    e.sent_at AS sentAt, e.created_at AS createdAt FROM lm_email_outbox e JOIN lm_orders o ON o.id = e.order_id
    WHERE o.order_no = ? AND o.user_id = ? AND e.email_type = ? ORDER BY e.id DESC LIMIT 1`, [orderNo, userId, type]);
  if (!email) throw new AppError(404, "MAIL_NOT_FOUND", "邮件不存在。");
  return email;
}

async function lockOrder(db: PoolConnection, orderNo: string, scope: OrderScope) {
  let selector = "o.order_no = ?";
  let params: SqlValue[] = [orderNo];
  if (scope && "orderId" in scope) {
    selector = "o.id = ?";
    params = [scope.orderId];
  } else if (scope) {
    selector += " AND o.user_id = ?";
    params.push(scope.userId);
  }
  const [order] = await rows<OrderRow>(db, `SELECT o.id, o.user_id AS userId, o.status, o.coupon_id AS couponId,
    o.payable_amount_cents AS payableAmountCents, o.shipping_carrier AS shippingCarrier,
    o.tracking_no AS trackingNo, (o.expires_at <= NOW()) AS expired
    FROM lm_orders o WHERE ${selector} FOR UPDATE`, params);
  return order;
}

export async function payOrder(orderNo: string, userId: number, actor: Actor) {
  const mailId = await withTransaction(async (db) => {
    const order = await lockOrder(db, orderNo, { userId });
    if (!order) throw orderMissing();
    if (["PAID", "SHIPPED", "COMPLETED"].includes(order.status)) return;
    if (order.status !== "PENDING_PAYMENT") throw stateConflict();
    const payment = await write(db, `UPDATE lm_orders SET status = 'PAID', payment_method = 'MOCK', payment_txn_no = ?,
      paid_at = NOW() WHERE id = ? AND expires_at > NOW()`, ["MOCK-" + orderNo, order.id]);
    if (payment.affectedRows !== 1) throw new AppError(409, "ORDER_EXPIRED", "订单已超时。");
    await snapshotOrderCategories(db, order.id);
    await write(db, `UPDATE lm_products p JOIN (
        SELECT product_id, SUM(quantity) AS units FROM lm_order_items WHERE order_id = ? GROUP BY product_id
      ) i ON i.product_id = p.id SET p.sales_count = p.sales_count + i.units`, [order.id]);
    await recordOrderEvent(db, order, "PENDING_PAYMENT", "PAID", actor, "模拟付款");
    return recordOrderEmail(db, order.id, "PAYMENT_RECEIPT");
  });
  await deliverAfterCommit(mailId);
  return getOrder(orderNo, userId);
}

export async function shipOrder(orderNo: string, carrier: string, trackingNo: string, actor: Actor) {
  const mailId = await withTransaction(async (db) => {
    const order = await lockOrder(db, orderNo, undefined);
    if (!order) throw orderMissing();
    if ((order.status === "SHIPPED" || order.status === "COMPLETED") &&
        order.shippingCarrier === carrier && order.trackingNo === trackingNo) return;
    if (order.status !== "PAID") throw stateConflict();
    await write(db, `UPDATE lm_orders SET status = 'SHIPPED', shipping_carrier = ?, tracking_no = ?,
      shipped_at = NOW() WHERE id = ?`, [carrier, trackingNo, order.id]);
    await recordOrderEvent(db, order, "PAID", "SHIPPED", actor, "录入物流信息");
    return recordOrderEmail(db, order.id, "SHIPMENT_CONFIRM");
  });
  await deliverAfterCommit(mailId);
  return getOrder(orderNo);
}

export async function confirmDelivery(orderNo: string, userId: number, actor: Actor) {
  const mailId = await withTransaction(async (db) => {
    const order = await lockOrder(db, orderNo, { userId });
    if (!order) throw orderMissing();
    if (order.status === "COMPLETED") return;
    if (order.status !== "SHIPPED") throw stateConflict();
    // 对账号加锁，保证并发确认收货时累计消费与等级一致。
    const [buyer] = await rows<{ totalSpentCents: number }>(db,
      "SELECT total_spent_cents AS totalSpentCents FROM lm_users WHERE id = ? FOR UPDATE", [userId]);
    const total = buyer.totalSpentCents + order.payableAmountCents;
    await write(db, "UPDATE lm_users SET total_spent_cents = ?, member_tier = ? WHERE id = ?",
      [total, memberTierFor(total), userId]);
    await write(db, "UPDATE lm_orders SET status = 'COMPLETED', completed_at = NOW() WHERE id = ?", [order.id]);
    await recordOrderEvent(db, order, "SHIPPED", "COMPLETED", actor, "确认收货");
    return recordOrderEmail(db, order.id, "DELIVERY_CONFIRM");
  });
  await deliverAfterCommit(mailId);
  return getOrder(orderNo, userId);
}

async function cancelLocked(db: PoolConnection, order: OrderRow, actor: Actor, reason: string, expired: boolean) {
  const items = await rows<{ skuId: number; quantity: number }>(db, `SELECT sku_id AS skuId, quantity
    FROM lm_order_items WHERE order_id = ? ORDER BY sku_id`, [order.id]);
  for (const item of items) {
    await write(db, "UPDATE lm_product_skus SET stock = stock + ? WHERE id = ?", [item.quantity, item.skuId]);
  }
  if (order.couponId !== null) {
    await write(db, "UPDATE lm_coupons SET used_count = used_count - 1 WHERE id = ? AND used_count > 0", [order.couponId]);
  }
  await write(db, `UPDATE lm_orders SET status = 'CANCELLED', cancel_reason = ?, cancelled_at = NOW()
    WHERE id = ?`, [reason, order.id]);
  await recordOrderEvent(db, order, "PENDING_PAYMENT", "CANCELLED", actor, reason, expired);
}

export async function cancelOrder(orderNo: string, actor: Actor, reason: string, userId?: number) {
  await withTransaction(async (db) => {
    const order = await lockOrder(db, orderNo, userId === undefined ? undefined : { userId });
    if (!order) throw orderMissing();
    if (order.status === "CANCELLED") return;
    if (order.status !== "PENDING_PAYMENT") throw stateConflict();
    await cancelLocked(db, order, actor, reason, false);
  });
  return getOrder(orderNo, userId);
}

export async function expireOrder(id: number) {
  return withTransaction(async (db) => {
    const order = await lockOrder(db, "", { orderId: id });
    if (!order || order.status !== "PENDING_PAYMENT" || !order.expired) return false;
    await cancelLocked(db, order, { id: null, role: "SYSTEM" }, "超时未付款", true);
    return true;
  });
}
