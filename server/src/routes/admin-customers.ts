import { Router } from "express";
import { z } from "zod";
import { pool, rows, withTransaction, write } from "../config/db.ts";
import type { SqlValue } from "../config/db.ts";
import { AppError, idParam, pageQuery, pageResult, parse } from "../middlewares/http.ts";
import { contains } from "../services/commerce.ts";
import { dateBounds, dateQuery } from "../services/report.service.ts";
import { downloadCsv } from "../utils/csv.ts";

const status = z.enum(["ACTIVE", "DISABLED"]);
const browseActions = z.enum(["LIST_VIEW", "SEARCH", "PRODUCT_DETAIL"]);
const purchaseActions = z.enum(["CART_ADD", "ORDER_CREATED", "ORDER_PAID", "ORDER_SHIPPED", "ORDER_COMPLETED",
  "ORDER_CANCELLED", "ORDER_EXPIRED"]);
const customerQuery = pageQuery.extend({ keyword: z.string().trim().max(160).optional(), status: status.optional(),
  tier: z.enum(["BRONZE", "SILVER", "GOLD"]).optional() });
const logFields = pageQuery.extend({
  keyword: z.string().trim().max(160).optional(),
  userId: idParam.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
const logSchemas = {
  browse: logFields.extend({ action: browseActions.optional() }).refine(({ from, to }) => !from || !to || from <= to),
  purchase: logFields.extend({ action: purchaseActions.optional() }).refine(({ from, to }) => !from || !to || from <= to),
};

const customerFields = `u.id, u.nickname, u.email, u.phone, u.member_tier AS memberTier, u.status, u.total_spent_cents AS totalSpentCents,
  u.created_at AS createdAt, u.last_login_at AS lastLoginAt`;
function customerMissing() { return new AppError(404, "CUSTOMER_NOT_FOUND", "顾客不存在。"); }

type LogQuery = z.output<typeof logFields> & { action?: string };
function logCriteria(kind: "browse" | "purchase", q: LogQuery) {
  const browse = kind === "browse";
  const args: SqlValue[] = [];
  const filters = ["1 = 1"];
  const { lower, upper } = dateBounds(q);
  if (q.userId) { filters.push("l.user_id = ?"); args.push(q.userId); }
  if (q.action) { filters.push("l.action_type = ?"); args.push(q.action); }
  if (lower) { filters.push("l.created_at >= ?"); args.push(lower); }
  if (upper) { filters.push("l.created_at < ?"); args.push(upper); }
  if (q.keyword) {
    filters.push(`(u.email LIKE ? ESCAPE '!' OR u.nickname LIKE ? ESCAPE '!' OR p.title LIKE ? ESCAPE '!'
      OR ${browse ? "l.search_keyword" : "o.order_no"} LIKE ? ESCAPE '!')`);
    args.push(...Array<string>(4).fill(contains(q.keyword)));
  }
  const from = `FROM ${browse ? "lm_browse_logs" : "lm_purchase_logs"} l
    LEFT JOIN lm_users u ON u.id = l.user_id LEFT JOIN lm_products p ON p.id = l.product_id
    ${browse ? "" : "LEFT JOIN lm_orders o ON o.id = l.order_id"} WHERE ${filters.join(" AND ")}`;
  const projection = `l.id, l.action_type AS action, l.user_id AS userId, u.nickname, u.email,
    p.title AS product, l.created_at AS createdAt,
    ${browse ? "l.search_keyword AS keyword, l.visitor_id AS visitorId" :
      "o.order_no AS orderNo, l.amount_cents AS amountCents, l.detail_json AS detail"}`;
  return { from, projection, args };
}

export const adminCustomersRouter = Router();
adminCustomersRouter.get("/customers", async (request, response) => {
  const q = parse(customerQuery, request.query);
  const args: SqlValue[] = [];
  const filters = ["u.role = 'CUSTOMER'"];
  if (q.keyword) {
    filters.push("(u.nickname LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!' OR u.phone LIKE ? ESCAPE '!')");
    args.push(...Array<string>(3).fill(contains(q.keyword)));
  }
  if (q.tier) { filters.push("u.member_tier = ?"); args.push(q.tier); }
  if (q.status) { filters.push("u.status = ?"); args.push(q.status); }
  const from = "FROM lm_users u WHERE " + filters.join(" AND ");
  const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total ${from}`, args);
  const items = await rows(pool, `SELECT ${customerFields}, (SELECT COUNT(*) FROM lm_orders o WHERE o.user_id = u.id) AS orderCount
    ${from} ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?`, [...args, q.pageSize, (q.page - 1) * q.pageSize]);
  response.json(pageResult(items, count.total, q.page, q.pageSize));
});
adminCustomersRouter.get("/customers/:id", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const detail = await withTransaction(async (db) => {
    const [customer] = await rows(db, `SELECT ${customerFields}, (SELECT COUNT(*) FROM lm_favorites f WHERE f.user_id = u.id) AS favoriteCount,
      (SELECT COUNT(*) FROM lm_orders o WHERE o.user_id = u.id) AS orderCount FROM lm_users u WHERE u.id = ? AND u.role = 'CUSTOMER'`, [id]);
    if (!customer) throw customerMissing();
    const orders = await rows(db, `SELECT order_no AS orderNo, status, payable_amount_cents AS payableCents,
      created_at AS createdAt FROM lm_orders WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 15`, [id]);
    const activity = await rows(db, `SELECT * FROM (
      SELECT l.id, 'browse' AS kind, l.action_type AS action, p.title AS product, l.search_keyword AS keyword,
        NULL AS orderNo, l.created_at AS createdAt FROM lm_browse_logs l
      LEFT JOIN lm_products p ON p.id = l.product_id WHERE l.user_id = ?
      UNION ALL
      SELECT l.id, 'purchase', l.action_type, p.title, NULL, o.order_no, l.created_at FROM lm_purchase_logs l
      LEFT JOIN lm_products p ON p.id = l.product_id LEFT JOIN lm_orders o ON o.id = l.order_id WHERE l.user_id = ?
    ) combined ORDER BY createdAt DESC, id DESC, kind LIMIT 50`, [id, id]);
    return { ...customer, orders, activity };
  });
  response.json(detail);
});
adminCustomersRouter.patch("/customers/:id/status", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const body = parse(z.object({ status }), request.body);
  await withTransaction(async (db) => {
    const result = await write(db, "UPDATE lm_users SET status = ? WHERE id = ? AND role = 'CUSTOMER'", [body.status, id]);
    if (!result.affectedRows) throw customerMissing();
    if (body.status === "DISABLED") await write(db, "DELETE FROM lm_user_sessions WHERE user_id = ?", [id]);
  });
  response.sendStatus(204);
});

for (const kind of ["browse", "purchase"] as const) {
  adminCustomersRouter.get(`/logs/${kind}`, async (request, response) => {
    const q = parse(logSchemas[kind], request.query);
    const { from, projection, args } = logCriteria(kind, q);
    const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total ${from}`, args);
    const items = await rows(pool, `SELECT ${projection} ${from} ORDER BY l.created_at DESC, l.id DESC LIMIT ? OFFSET ?`,
      [...args, q.pageSize, (q.page - 1) * q.pageSize]);
    response.json(pageResult(items, count.total, q.page, q.pageSize));
  });
  adminCustomersRouter.get(`/logs/${kind}/export.csv`, async (request, response) => {
    const { from, projection, args } = logCriteria(kind, parse(logSchemas[kind], request.query));
    const entries = await rows<{ createdAt: Date; action: string; nickname: string | null; email: string | null; product: string | null;
      keyword?: string; orderNo?: string; amountCents?: number }>(pool,
      `SELECT ${projection} ${from} ORDER BY l.created_at DESC, l.id DESC`, args);
    downloadCsv(response, `luomu-${kind}.csv`, ["时间（UTC）", "行为", "顾客", "邮箱", "商品", kind === "browse" ? "关键词" : "订单", "金额（分）"],
      entries.map((row) => [row.createdAt, row.action, row.nickname, row.email, row.product, row.keyword ?? row.orderNo, row.amountCents]));
  });
}

adminCustomersRouter.get("/logs/popular-searches", async (request, response) => {
  const { from, args } = logCriteria("browse", { ...parse(dateQuery, request.query), action: "SEARCH", page: 1, pageSize: 10 });
  response.json(await rows(pool, `SELECT MIN(l.search_keyword) AS keyword, COUNT(*) AS count ${from}
    AND l.search_keyword IS NOT NULL AND l.search_keyword <> '' GROUP BY l.search_keyword ORDER BY count DESC, keyword LIMIT 10`, args));
});
