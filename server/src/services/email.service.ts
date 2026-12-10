import { createHash } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import nodemailer from "nodemailer";
import { pool, rows, write } from "../config/db.ts";
import { readInteger } from "../config/env.ts";
import { AppError } from "../middlewares/http.ts";
import { escapeHtml } from "../utils/html.ts";

type MailType = "PAYMENT_RECEIPT" | "SHIPMENT_CONFIRM" | "DELIVERY_CONFIRM";
type MailStatus = "SENT" | "FAILED" | "MOCKED";
const configuredMode = process.env.MAIL_MODE ?? "mock";
if (configuredMode !== "mock" && configuredMode !== "smtp") throw new Error("MAIL_MODE 只能是 mock 或 smtp。");
const subjects = {
  PAYMENT_RECEIPT: "落木订单付款成功",
  SHIPMENT_CONFIRM: "落木订单已发货",
  DELIVERY_CONFIRM: "落木订单已确认收货",
} satisfies Record<MailType, string>;

interface MailOrder {
  orderNo: string;
  email: string;
  nickname: string;
  payableAmountCents: number;
  shippingCarrier: string | null;
  trackingNo: string | null;
  address: { recipientName: string; phone: string; province: string; city: string; district: string; detail: string };
  completedAt: Date | null;
  memberTier: string;
  totalSpentCents: number;
}

type MailItem = { title: string; spec: string; quantity: number };

function amount(cents: number) {
  return "¥" + (cents / 100).toFixed(2);
}

function renderEmail(type: MailType, order: MailOrder, items: MailItem[]) {
  const escape = escapeHtml;
  let extra = "";
  if (type === "SHIPMENT_CONFIRM") {
    const address = order.address;
    extra = `<p>物流：${escape(order.shippingCarrier)}（${escape(order.trackingNo)}）</p>
      <p>收货：${escape(address.recipientName)} ${escape(address.phone)}
      ${escape([address.province, address.city, address.district, address.detail].join(" "))}</p>`;
  } else if (type === "DELIVERY_CONFIRM") {
    extra = `<p>收货时间：${escape(order.completedAt?.toISOString())}</p>
      <p>累计消费：${escape(amount(order.totalSpentCents))} · 会员等级：${escape(order.memberTier)}</p>`;
  }
  return `<main style="font-family:sans-serif;color:#292925"><h1>${subjects[type]}</h1>
    <p>${escape(order.nickname)}，您好。</p><p>订单号：${escape(order.orderNo)}</p>
    <ul>${items.map((item) => `<li>${escape(item.title)} · ${escape(item.spec)} × ${escape(item.quantity)}</li>`).join("")}</ul>
    <p>实付：${escape(amount(order.payableAmountCents))}</p>${extra}</main>`;
}

export async function recordOrderEmail(db: PoolConnection, orderId: number, type: MailType) {
  const [order] = await rows<MailOrder>(db, `SELECT o.order_no AS orderNo, u.email, u.nickname, o.payable_amount_cents AS payableAmountCents,
    o.shipping_carrier AS shippingCarrier, o.tracking_no AS trackingNo, o.address_snapshot_json AS address,
    o.completed_at AS completedAt, u.member_tier AS memberTier, u.total_spent_cents AS totalSpentCents
    FROM lm_orders o JOIN lm_users u ON u.id = o.user_id WHERE o.id = ?`, [orderId]);
  const items = await rows<MailItem>(db,
    "SELECT product_title AS title, spec_summary AS spec, quantity FROM lm_order_items WHERE order_id = ? ORDER BY id", [orderId]);
  const mock = configuredMode === "mock";
  const result = await write(db, `INSERT INTO lm_email_outbox
    (order_id, recipient_email, email_type, subject, html_body, delivery_mode, status, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  [orderId, order.email, type, subjects[type], renderEmail(type, order, items),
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
