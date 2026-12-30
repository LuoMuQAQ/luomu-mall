import { createHash } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import nodemailer from "nodemailer";
import { pool, rows, write } from "../config/db.ts";
import { readInteger } from "../config/env.ts";
import { AppError } from "../middlewares/http.ts";
import { orderEmailSubjects, renderOrderEmail } from "./orderEmailTemplate.ts";
import type { OrderEmailAddress, OrderEmailItem, OrderEmailType } from "./orderEmailTemplate.ts";

type MailType = OrderEmailType;
type MailStatus = "SENT" | "FAILED" | "MOCKED";
const configuredMode = process.env.MAIL_MODE ?? "mock";
if (configuredMode !== "mock" && configuredMode !== "smtp") throw new Error("MAIL_MODE 只能是 mock 或 smtp。");
const subjects = orderEmailSubjects;

interface MailOrder {
  orderNo: string;
  email: string;
  nickname: string;
  paymentMethod: string | null;
  subtotalCents: number;
  couponCode: string | null;
  couponDiscountCents: number;
  memberDiscountCents: number;
  shippingFeeCents: number;
  payableAmountCents: number;
  paidAt: Date | null;
  shippedAt: Date | null;
  completedAt: Date | null;
  shippingCarrier: string | null;
  trackingNo: string | null;
  address: OrderEmailAddress | string | null;
  memberTier: string;
  totalSpentCents: number;
}

export async function recordOrderEmail(db: PoolConnection, orderId: number, type: MailType) {
  const [order] = await rows<MailOrder>(db, `SELECT o.order_no AS orderNo, u.email, u.nickname,
    o.payment_method AS paymentMethod,
    o.subtotal_cents AS subtotalCents,
    o.coupon_code AS couponCode,
    o.coupon_discount_cents AS couponDiscountCents,
    o.member_discount_cents AS memberDiscountCents,
    o.shipping_fee_cents AS shippingFeeCents,
    o.payable_amount_cents AS payableAmountCents,
    o.paid_at AS paidAt,
    o.shipped_at AS shippedAt,
    o.completed_at AS completedAt,
    o.shipping_carrier AS shippingCarrier,
    o.tracking_no AS trackingNo,
    o.address_snapshot_json AS address,
    u.member_tier AS memberTier,
    u.total_spent_cents AS totalSpentCents
    FROM lm_orders o JOIN lm_users u ON u.id = o.user_id WHERE o.id = ?`, [orderId]);
  const items = await rows<OrderEmailItem>(db,
    `SELECT product_title AS title, spec_summary AS spec, quantity,
      unit_price_cents AS unitPriceCents, subtotal_cents AS subtotalCents
     FROM lm_order_items WHERE order_id = ? ORDER BY id`, [orderId]);
  const mock = configuredMode === "mock";
  const result = await write(db, `INSERT INTO lm_email_outbox
    (order_id, recipient_email, email_type, subject, html_body, delivery_mode, status, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  [orderId, order.email, type, subjects[type], renderOrderEmail(type, order, items),
    mock ? "MOCK" : "SMTP", mock ? "MOCKED" : "FAILED", mock ? null : "等待投递"]);
  return mock ? undefined : result.insertId;
}

interface StoredMail {
  email: string;
  subject: string;
  html: string;
  status: MailStatus;
  deliveryMode: "SMTP" | "MOCK";
}

async function deliverEmail(id: number, retry: boolean): Promise<MailStatus> {
  const db = await pool.getConnection();
  const lockName = "luomu:email:" + createHash("sha256").update(`${db.config.database}:${id}`).digest("base64url");
  let locked = false;
  try {
    const [lock] = await rows<{ acquired: number | null }>(db, "SELECT GET_LOCK(?, 0) AS acquired", [lockName]);
    if (lock.acquired !== 1) throw new AppError(409, "MAIL_BUSY", "邮件正在投递。");
    locked = true;
    const [mail] = await rows<StoredMail>(db, `SELECT recipient_email AS email, subject, html_body AS html, status,
      delivery_mode AS deliveryMode FROM lm_email_outbox WHERE id = ?`, [id]);
    if (!mail) throw new AppError(404, "MAIL_NOT_FOUND", "邮件不存在。");
    if (mail.status !== "FAILED" || mail.deliveryMode !== "SMTP") return mail.status;
    if (configuredMode !== "smtp") throw new AppError(409, "MAIL_MODE_MISMATCH", "请启用 SMTP 后再重发。");

    let failed = true;
    let failureMessage = "SMTP 投递失败";
    try {
      const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from } = process.env;
      if (!host || !user || !pass || !from) {
        failureMessage = "SMTP 配置不完整";
      } else {
        const port = readInteger("SMTP_PORT", 465, 1, 65535);
        const transport = nodemailer.createTransport({
          host, port, secure: port === 465, requireTLS: port !== 465,
          auth: { user, pass }, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
        });
        try {
          const result = await transport.sendMail({ from, to: { name: "", address: mail.email }, subject: mail.subject, html: mail.html });
          failed = result.accepted.length === 0;
        } finally {
          transport.close();
        }
      }
    } catch (error) {
      if (error instanceof Error && "code" in error && typeof error.code === "string" && /^[A-Z0-9_]+$/.test(error.code)) {
        failureMessage += `（${error.code}）`;
      }
    }
    const status = failed ? "FAILED" : "SENT";
    await write(db, `UPDATE lm_email_outbox SET status = ?, error_message = ?, sent_at = IF(?, NOW(), NULL),
      retry_count = retry_count + ? WHERE id = ?`, [status, failed ? failureMessage : null, !failed, retry ? 1 : 0, id]);
    return status;
  } finally {
    if (locked) {
      try {
        await db.execute("DO RELEASE_LOCK(?)", [lockName]);
      } catch {
        db.destroy();
      }
    }
    db.release();
  }
}

export async function deliverAfterCommit(id?: number) {
  if (!id) return;
  try {
    await deliverEmail(id, false);
  } catch {
    console.error("邮件暂未投递，可通过管理接口重试", id);
  }
}

export function retryEmail(id: number) {
  return deliverEmail(id, true);
}
