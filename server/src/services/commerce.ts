import type { PoolConnection } from "mysql2/promise";
import { rows } from "../config/db.ts";
import { AppError } from "../middlewares/http.ts";
import type { MemberTier } from "./auth.service.ts";

export async function lockBuyer(db: PoolConnection, userId: number) {
  const [buyer] = await rows<{ id: number; memberTier: MemberTier; totalSpentCents: number }>(db,
    "SELECT id, member_tier AS memberTier, total_spent_cents AS totalSpentCents FROM lm_users " +
    "WHERE id = ? AND status = 'ACTIVE' FOR UPDATE", [userId]);
  if (!buyer) throw new AppError(401, "AUTH_REQUIRED", "请先登录。");
  return buyer;
}

export function contains(value: string) {
  return "%" + value.replace(/[!%_]/g, "!$&") + "%";
}
