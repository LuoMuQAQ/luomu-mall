import { Router } from "express";
import type { Request } from "express";
import { z } from "zod";
import { requireAuth, requireUser } from "../middlewares/auth.ts";
import { orderNumber, pageQuery, parse, positiveId } from "../middlewares/http.ts";
import { createOrder, getSubmissionStatus, previewOrder } from "../services/checkout.service.ts";
import { orderStatuses } from "../services/order-events.ts";
import { cancelOrder, confirmDelivery, getOrder, getOrderMessage, listOrders, payOrder } from "../services/order.service.ts";
import { writeReview } from "./reviews.ts";

export const orderFilter = pageQuery.extend({
  status: z.enum(orderStatuses).optional(),
  keyword: z.string().trim().min(1).max(160).optional(),
});
const commonCheckout = {
  addressId: positiveId,
  couponCode: z.string().trim().min(1).max(40).optional(),
  buyerRemark: z.string().trim().max(500).optional(),
  // 稳定提交标识：同一次购买的首次提交、断网恢复与重发共用，新购买换新标识。
  // 缺省时兼容旧客户端（不去重）；试算请求携带时忽略。
  submissionKey: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/).optional(),
  // 最近一次成功试算的服务端签名；缺省时兼容不发送凭据的旧客户端。
  quoteToken: z.string().trim().min(1).max(4096).optional(),
};
const submissionKeyParam = z.object({
  submissionKey: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
});
const cartCheckoutBody = z.object({
  ...commonCheckout,
  cartItemIds: z.array(positiveId).min(1).max(100).refine((ids) => new Set(ids).size === ids.length),
  skuId: z.never().optional(),
  quantity: z.never().optional(),
});
const directCheckoutBody = z.object({
  ...commonCheckout,
  skuId: positiveId,
  quantity: z.int().min(1).max(999),
  cartItemIds: z.never().optional(),
});
const checkoutBody = z.union([cartCheckoutBody, directCheckoutBody]);
const mailType = z.enum(["PAYMENT_RECEIPT", "SHIPMENT_CONFIRM", "DELIVERY_CONFIRM"]);

export function requestActor(request: Request) {
  const { id, role } = requireUser(request);
  return { id, role, ip: request.ip?.slice(0, 45) ?? null };
}

export const ordersRouter = Router();
ordersRouter.use(requireAuth);
ordersRouter.post("/preview", async (request, response) => {
  response.json(await previewOrder(requireUser(request).id, parse(checkoutBody, request.body)));
});
ordersRouter.post("/", async (request, response) => {
  const order = await createOrder(requireUser(request).id, parse(checkoutBody, request.body), requestActor(request));
  // 命中同一用户、同一提交标识的原请求时返回 200 与原订单；真正的首次下单仍返回 201。
  response.status(order.idempotentReplay ? 200 : 201).json(order);
});
ordersRouter.get("/", async (request, response) => {
  response.json(await listOrders(parse(orderFilter, request.query), requireUser(request).id));
});
ordersRouter.get("/submissions/:submissionKey", async (request, response) => {
  // 只读查询，必须在 /:orderNo 之前注册；未知标识与其他账户的标识返回同一形状。
  response.json(await getSubmissionStatus(requireUser(request).id,
    parse(submissionKeyParam, request.params).submissionKey));
});
ordersRouter.get("/:orderNo", async (request, response) => {
  response.json(await getOrder(parse(orderNumber, request.params.orderNo), requireUser(request).id));
});
ordersRouter.get("/:orderNo/emails/:type", async (request, response) => {
  response.json(await getOrderMessage(parse(orderNumber, request.params.orderNo), requireUser(request).id, parse(mailType, request.params.type)));
});
ordersRouter.post("/:orderNo/pay", async (request, response) => {
  response.json(await payOrder(parse(orderNumber, request.params.orderNo), requireUser(request).id, requestActor(request)));
});
ordersRouter.post("/:orderNo/confirm-delivery", async (request, response) => {
  response.json(await confirmDelivery(parse(orderNumber, request.params.orderNo), requireUser(request).id, requestActor(request)));
});
ordersRouter.post("/:orderNo/cancel", async (request, response) => {
  response.json(await cancelOrder(parse(orderNumber, request.params.orderNo), requestActor(request), "顾客取消", requireUser(request).id));
});
ordersRouter.post("/:orderNo/items/:itemId/review", writeReview);
