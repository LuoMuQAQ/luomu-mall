import type { PoolConnection } from "mysql2/promise";
import { write } from "../config/db.ts";
import type { Role } from "./auth.service.ts";

export const orderStatuses = ["PENDING_PAYMENT", "PAID", "SHIPPED", "COMPLETED", "CANCELLED"] as const;
export type OrderStatus = typeof orderStatuses[number];
export type Actor = { id: number | null; role: Role | "SYSTEM"; ip?: string | null };
const actions = {
  PENDING_PAYMENT: "ORDER_CREATED",
  PAID: "ORDER_PAID",
  SHIPPED: "ORDER_SHIPPED",
  COMPLETED: "ORDER_COMPLETED",
  CANCELLED: "ORDER_CANCELLED",
} as const;

export async function recordOrderEvent(
  db: PoolConnection,
  order: { id: number; userId: number; payableAmountCents: number },
  from: OrderStatus | null,
  to: OrderStatus,
  actor: Actor,
  remark: string | null = null,
  expired = false,
) {
  await write(db, `INSERT INTO lm_order_events (order_id, from_status, to_status, operator_id, operator_role, remark)
    VALUES (?, ?, ?, ?, ?, ?)`, [order.id, from, to, actor.id, actor.role, remark]);
  await write(db, `INSERT INTO lm_purchase_logs (user_id, order_id, action_type, amount_cents, detail_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?)`, [order.userId, order.id, expired ? "ORDER_EXPIRED" : actions[to], order.payableAmountCents,
    JSON.stringify({ from, to, remark }), actor.ip ?? null]);
}
