import { pool, rows } from "../config/db.ts";
import { readInteger } from "../config/env.ts";
import { expireOrder } from "../services/order.service.ts";

let inProgress: Promise<{ scanned: number; expired: number; failed: number }> | undefined;

async function sweep() {
  const candidates = await rows<{ id: number }>(pool, `SELECT id FROM lm_orders
    WHERE status = 'PENDING_PAYMENT' AND expires_at <= NOW()
    ORDER BY expires_at, id LIMIT 50`);
  let expired = 0;
  let failed = 0;
  for (const candidate of candidates) {
    try {
      if (await expireOrder(candidate.id)) expired++;
    } catch {
      failed++;
      console.error("超时订单处理失败", candidate.id);
    }
  }
  return { scanned: candidates.length, expired, failed };
}

export function sweepExpiredOrders() {
  inProgress ??= sweep().finally(() => { inProgress = undefined; });
  return inProgress;
}

export function startOrderSweep() {
  const intervalMs = readInteger("ORDER_SWEEP_INTERVAL_MS", 60_000, 100, 86_400_000);
  const run = () => { void sweepExpiredOrders().catch(() => console.error("暂时无法扫描超时订单。")); };
  const timer = setInterval(run, intervalMs);
  timer.unref();
  run();
  return async () => {
    clearInterval(timer);
    await inProgress?.catch(() => {});
  };
}
