import { Router } from "express";
import { z } from "zod";
import { pool, rows } from "../config/db.ts";
import { sweepExpiredOrders } from "../jobs/expireOrders.job.ts";
import { requireAdmin } from "../middlewares/auth.ts";
import { AppError, idParam, orderNumber, pageQuery, pageResult, parse } from "../middlewares/http.ts";
import { retryEmail } from "../services/email.service.ts";
import { cancelOrder, getOrder, listOrders, orderCriteria, shipOrder } from "../services/order.service.ts";
import { listOrderExport } from "../services/report.service.ts";
import { listReviews, moderateReview } from "../services/review.service.ts";
import { downloadCsv } from "../utils/csv.ts";
import { adminCatalogRouter } from "./admin-catalog.ts";
import { adminCustomersRouter } from "./admin-customers.ts";
import { adminReportRouter } from "./admin-report.ts";
import { adminAuthRouter } from "./auth.ts";
import { orderFilter, requestActor } from "./orders.ts";

const shipmentBody = z.object({ carrier: z.string().trim().min(1).max(80), trackingNo: z.string().trim().min(1).max(100) });
const cancelBody = z.object({ reason: z.string().trim().min(1).max(255).default("后台取消") });
const orderQuery = orderFilter.extend({ from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine(({ from, to }) => !from || !to || from <= to);
const reviewChanges = z.object({ isVisible: z.boolean().optional(), reply: z.string().trim().min(1).max(2000).nullable().optional() })
  .refine((body) => body.isVisible !== undefined || body.reply !== undefined);
const emailQuery = pageQuery.extend({ status: z.enum(["SENT", "MOCKED", "FAILED"]).optional() });
const emailFields = `e.id, o.order_no AS orderNo, e.email_type AS type, e.recipient_email AS recipient,
  e.subject, e.status, e.delivery_mode AS deliveryMode, e.error_message AS errorMessage,
  e.retry_count AS retryCount, e.sent_at AS sentAt, e.created_at AS createdAt`;

export const adminRouter = Router();
adminRouter.use("/auth", adminAuthRouter);
adminRouter.use(requireAdmin);
adminRouter.use(adminCatalogRouter, adminCustomersRouter, adminReportRouter);

adminRouter.get("/orders", async (request, response) => {
  response.json(await listOrders(parse(orderQuery, request.query)));
});
adminRouter.get("/orders/export.csv", async (request, response) => {
  const { where, args } = orderCriteria(parse(orderQuery, request.query));
  const orders = await listOrderExport(where, args);
  downloadCsv(response, "luomu-orders.csv", ["订单编号", "状态", "顾客", "邮箱", "实付（分）", "物流公司", "运单", "下单时间（UTC）", "支付时间（UTC）"],
    orders.map((row) => [row.orderNo, row.status, row.buyer, row.email, row.payableCents, row.carrier, row.trackingNo, row.createdAt, row.paidAt]));
});
adminRouter.post("/orders/expire", async (_request, response) => {
  response.json(await sweepExpiredOrders());
});
adminRouter.get("/orders/:orderNo", async (request, response) => {
  response.json(await getOrder(parse(orderNumber, request.params.orderNo)));
});
adminRouter.post("/orders/:orderNo/ship", async (request, response) => {
  const { carrier, trackingNo } = parse(shipmentBody, request.body);
  response.json(await shipOrder(parse(orderNumber, request.params.orderNo), carrier, trackingNo, requestActor(request)));
});
adminRouter.post("/orders/:orderNo/cancel", async (request, response) => {
  const { reason } = parse(cancelBody, request.body ?? {});
  response.json(await cancelOrder(parse(orderNumber, request.params.orderNo), requestActor(request), reason));
});

adminRouter.get("/reviews", async (request, response) => {
  const { page, pageSize } = parse(pageQuery, request.query);
  response.json(await listReviews(page, pageSize));
});
adminRouter.patch("/reviews/:id", async (request, response) => {
  response.json(await moderateReview(parse(idParam, request.params.id), parse(reviewChanges, request.body)));
});

adminRouter.get("/emails", async (request, response) => {
  const { page, pageSize, status } = parse(emailQuery, request.query);
  const where = status ? "WHERE e.status = ?" : "";
  const params = status ? [status] : [];
  const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total FROM lm_email_outbox e ${where}`, params);
  const items = await rows(pool, `SELECT ${emailFields} FROM lm_email_outbox e JOIN lm_orders o ON o.id = e.order_id
    ${where} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  response.json(pageResult(items, count.total, page, pageSize));
});
adminRouter.get("/emails/:id", async (request, response) => {
  const [mail] = await rows(pool, `SELECT ${emailFields}, e.html_body AS html FROM lm_email_outbox e
    JOIN lm_orders o ON o.id = e.order_id WHERE e.id = ?`, [parse(idParam, request.params.id)]);
  if (!mail) throw new AppError(404, "MAIL_NOT_FOUND", "邮件不存在。");
  response.json(mail);
});
adminRouter.post("/emails/:id/retry", async (request, response) => {
  const id = parse(idParam, request.params.id);
  response.json({ id, status: await retryEmail(id) });
});
