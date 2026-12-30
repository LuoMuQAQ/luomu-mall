import { escapeHtml } from "../utils/html.ts";

export type OrderEmailType = "PAYMENT_RECEIPT" | "SHIPMENT_CONFIRM" | "DELIVERY_CONFIRM";

export const orderEmailSubjects = {
  PAYMENT_RECEIPT: "落木订单付款成功",
  SHIPMENT_CONFIRM: "落木订单已发货",
  DELIVERY_CONFIRM: "落木订单已确认收货",
} satisfies Record<OrderEmailType, string>;

export interface OrderEmailAddress {
  recipientName?: string | null;
  phone?: string | null;
  province?: string | null;
  city?: string | null;
  district?: string | null;
  detail?: string | null;
}

export interface OrderEmailItem {
  title?: string | null;
  spec?: string | null;
  quantity?: number | string | null;
  unitPriceCents?: number | bigint | string | null;
  subtotalCents?: number | bigint | string | null;
}

export interface OrderEmailData {
  orderNo?: string | null;
  nickname?: string | null;
  paymentMethod?: string | null;
  subtotalCents?: number | bigint | string | null;
  couponCode?: string | null;
  couponDiscountCents?: number | bigint | string | null;
  memberDiscountCents?: number | bigint | string | null;
  shippingFeeCents?: number | bigint | string | null;
  payableAmountCents?: number | bigint | string | null;
  paidAt?: Date | string | null;
  shippedAt?: Date | string | null;
  completedAt?: Date | string | null;
  shippingCarrier?: string | null;
  trackingNo?: string | null;
  address?: OrderEmailAddress | string | null;
  memberTier?: string | null;
  totalSpentCents?: number | bigint | string | null;
}

const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Segoe UI', Arial, sans-serif";
const FONT_SERIF = "'Songti SC', 'STZhongsong', 'STSong', 'SimSun', Georgia, serif";
const FONT_MONO = "ui-monospace, 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";

const COLOR = {
  page: "#f8f7f4",
  surface: "#ffffff",
  soft: "#f6f5f2",
  ink: "#28271f",
  inkSecondary: "#45443b",
  muted: "#666459",
  line: "#e7e6df",
  lineSubtle: "#f0efe9",
  brand: "#784535",
  promo: "#a0412e",
} as const;

const MEMBER_TIER_LABELS: Record<string, string> = {
  BRONZE: "青铜会员",
  SILVER: "白银会员",
  GOLD: "黄金会员",
};

const shanghaiDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseCents(value: number | bigint | string | null | undefined): bigint | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
    return BigInt(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
  }
  return null;
}

function formatBigIntCents(cents: bigint, options: { minusPrefix?: boolean } = {}): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const yuan = abs / 100n;
  const fen = (abs % 100n).toString().padStart(2, "0");
  const yuanFormatted = yuan.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const prefix = negative || options.minusPrefix ? "−" : "";
  return `${prefix}¥${yuanFormatted}.${fen}`;
}

export function formatRmbCents(value: number | bigint | string | null | undefined): string | null {
  const cents = parseCents(value);
  return cents === null ? null : formatBigIntCents(cents);
}

export function formatBeijingTime(value: Date | string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of shanghaiDateTimeFormatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  const { year, month, day, hour, minute, second } = parts;
  if (!year || !month || !day || !hour || !minute || !second) return null;
  const normalizedHour = hour === "24" ? "00" : hour;
  return `${year}-${month}-${day} ${normalizedHour}:${minute}:${second}（北京时间）`;
}

export function formatMemberTier(tier: string | null | undefined): string | null {
  const normalized = cleanText(tier)?.toUpperCase();
  if (!normalized) return null;
  return Object.prototype.hasOwnProperty.call(MEMBER_TIER_LABELS, normalized)
    ? MEMBER_TIER_LABELS[normalized]
    : null;
}

function normalizeAddress(address: OrderEmailData["address"]): OrderEmailAddress | null {
  if (!address) return null;
  if (typeof address === "string") {
    try {
      const parsed: unknown = JSON.parse(address);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as OrderEmailAddress)
        : null;
    } catch {
      return null;
    }
  }
  return typeof address === "object" && !Array.isArray(address) ? address : null;
}

function formatPositiveQuantity(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return null;
  return String(numeric);
}

/** 收件箱摘要：简短概括订单状态，不含姓名、电话、地址或完整运单号。 */
export function buildOrderEmailPreheader(type: OrderEmailType, order: OrderEmailData): string {
  const orderNo = cleanText(order.orderNo);
  const payable = formatRmbCents(order.payableAmountCents);
  const orderRef = orderNo ? `订单 ${orderNo} ` : "您的落木订单";
  if (type === "PAYMENT_RECEIPT") {
    const isMock = cleanText(order.paymentMethod)?.toUpperCase() === "MOCK";
    const amountPart = payable ? `${isMock ? "金额" : "实付"} ${payable}，` : "";
    return `${orderRef}${isMock ? "模拟付款成功" : "付款成功"}，${amountPart}已进入待发货状态。`;
  }
  if (type === "SHIPMENT_CONFIRM") {
    return `${orderRef}已发货，请留意查收并在收到后确认收货。`;
  }
  return `${orderRef}已确认收货，本次实付已计入累计消费。`;
}

function renderKeyValueRow(
  label: string,
  valueHtml: string,
  options: { first?: boolean; borderColor?: string; valueStyle?: string } = {},
) {
  const borderTop = options.first ? "" : `border-top:1px solid ${options.borderColor ?? COLOR.lineSubtle};`;
  const paddingTop = options.first ? "0" : "9px";
  return `<tr>
    <td class="lm-kv-label" valign="top" width="76" style="padding:${paddingTop} 12px 9px 0;${borderTop}width:64px;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLOR.muted};white-space:nowrap;">${escapeHtml(label)}</td>
    <td class="lm-kv-value" valign="top" style="padding:${paddingTop} 0 9px 0;${borderTop}font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLOR.ink};overflow-wrap:anywhere;word-break:break-word;${options.valueStyle ?? ""}">${valueHtml}</td>
  </tr>`;
}

function renderSectionHeading(title: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
    <tr>
      <td style="padding:26px 0 10px 0;border-bottom:1px solid ${COLOR.line};font-family:${FONT_SANS};font-size:14px;font-weight:600;line-height:1.4;color:${COLOR.ink};letter-spacing:0.2px;">${escapeHtml(title)}</td>
    </tr>
  </table>`;
}

function renderItemsSection(heading: string, items: OrderEmailItem[]) {
  const rowsHtml =
    items.length > 0
      ? items
          .map((item, index) => {
            const title = cleanText(item.title) ?? "未命名商品";
            const spec = cleanText(item.spec);
            const qty = formatPositiveQuantity(item.quantity);
            const unitPrice = formatRmbCents(item.unitPriceCents);
            const subtotal = formatRmbCents(item.subtotalCents);
            const borderTop = index === 0 ? "" : `border-top:1px solid ${COLOR.lineSubtle};`;
            const unitHint =
              qty && Number(qty) > 1 && unitPrice
                ? `<div style="margin-top:2px;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLOR.muted};">单价 ${escapeHtml(unitPrice)}</div>`
                : "";
            const specHtml = spec
              ? `<div style="margin-top:3px;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLOR.muted};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(spec)}</div>`
              : "";
            const rightAmountHtml = subtotal
              ? `<div style="font-family:${FONT_SANS};font-size:15px;font-weight:600;line-height:1.5;color:${COLOR.ink};font-variant-numeric:tabular-nums;white-space:nowrap;">${escapeHtml(subtotal)}</div>`
              : `<div style="font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLOR.muted};white-space:nowrap;">暂未提供</div>`;
            const rightQtyHtml = qty
              ? `<div style="margin-top:3px;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLOR.muted};white-space:nowrap;">&times; ${escapeHtml(qty)}</div>`
              : "";

            return `<tr>
              <td valign="top" style="padding:14px 12px 14px 0;${borderTop}text-align:left;font-family:${FONT_SANS};overflow-wrap:anywhere;word-break:break-word;">
                <div style="font-family:${FONT_SANS};font-size:15px;font-weight:600;line-height:1.5;color:${COLOR.ink};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(title)}</div>
                ${specHtml}
                ${unitHint}
              </td>
              <td valign="top" align="right" width="96" style="padding:14px 0 14px 8px;${borderTop}text-align:right;vertical-align:top;white-space:nowrap;width:96px;font-family:${FONT_SANS};">
                ${rightAmountHtml}
                ${rightQtyHtml}
              </td>
            </tr>`;
          })
          .join("")
      : `<tr>
          <td colspan="2" style="padding:16px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLOR.muted};">暂无商品明细</td>
        </tr>`;

  return `${renderSectionHeading(heading)}
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:0;border-bottom:1px solid ${COLOR.line};">
    ${rowsHtml}
  </table>`;
}

function renderCostRow(
  labelHtml: string,
  valueText: string,
  options: { color?: string; bold?: boolean; paddingTop?: string; paddingBottom?: string; borderTop?: string; fontSize?: string } = {},
) {
  const color = options.color ?? COLOR.ink;
  const weight = options.bold ? "600" : "400";
  const fontSize = options.fontSize ?? "14px";
  const paddingTop = options.paddingTop ?? "6px";
  const paddingBottom = options.paddingBottom ?? "6px";
  const borderTop = options.borderTop ? `border-top:${options.borderTop};` : "";
  return `<tr>
    <td valign="top" style="padding:${paddingTop} 12px ${paddingBottom} 0;${borderTop}text-align:left;font-family:${FONT_SANS};font-size:${fontSize};line-height:1.6;color:${options.bold ? COLOR.ink : COLOR.muted};overflow-wrap:anywhere;word-break:break-word;">${labelHtml}</td>
    <td valign="top" align="right" style="padding:${paddingTop} 0 ${paddingBottom} 8px;${borderTop}text-align:right;white-space:nowrap;width:1%;font-family:${FONT_SANS};font-size:${fontSize};font-weight:${weight};line-height:1.6;color:${color};font-variant-numeric:tabular-nums;">${escapeHtml(valueText)}</td>
  </tr>`;
}

function renderCostSection(
  heading: string,
  order: OrderEmailData,
  options: { totalLabel: string; highlightTotal?: boolean; totalNote?: string | null },
) {
  const subtotal = parseCents(order.subtotalCents);
  const couponDiscount = parseCents(order.couponDiscountCents);
  const memberDiscount = parseCents(order.memberDiscountCents);
  const shippingFee = parseCents(order.shippingFeeCents);
  const payable = parseCents(order.payableAmountCents);
  const couponCode = cleanText(order.couponCode);

  const lines: string[] = [];
  if (subtotal !== null) {
    lines.push(renderCostRow("商品小计", formatBigIntCents(subtotal), { paddingTop: "12px" }));
  }
  if (couponDiscount !== null && couponDiscount > 0n) {
    const label = couponCode
      ? `优惠券 <span style="font-family:${FONT_MONO};font-size:12px;color:${COLOR.muted};">${escapeHtml(couponCode)}</span>`
      : "优惠券";
    lines.push(
      renderCostRow(label, formatBigIntCents(couponDiscount, { minusPrefix: true }), {
        color: COLOR.promo,
        paddingTop: lines.length === 0 ? "12px" : "6px",
      }),
    );
  }
  if (memberDiscount !== null && memberDiscount > 0n) {
    lines.push(
      renderCostRow("会员折扣", formatBigIntCents(memberDiscount, { minusPrefix: true }), {
        color: COLOR.promo,
        paddingTop: lines.length === 0 ? "12px" : "6px",
      }),
    );
  }
  if (shippingFee !== null) {
    lines.push(
      renderCostRow("运费", shippingFee === 0n ? "免运费" : formatBigIntCents(shippingFee), {
        paddingTop: lines.length === 0 ? "12px" : "6px",
      }),
    );
  }

  const totalText = payable !== null ? formatBigIntCents(payable) : "暂未提供";
  lines.push(
    renderCostRow(escapeHtml(options.totalLabel), totalText, {
      color: options.highlightTotal && payable !== null ? COLOR.promo : COLOR.ink,
      bold: true,
      fontSize: "16px",
      paddingTop: "12px",
      paddingBottom: options.totalNote ? "4px" : "4px",
      borderTop: `1px solid ${COLOR.line}`,
    }),
  );

  const noteHtml = options.totalNote
    ? `<p style="margin:0;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLOR.muted};text-align:right;">${escapeHtml(options.totalNote)}</p>`
    : "";

  return `${renderSectionHeading(heading)}
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
    ${lines.join("")}
  </table>
  ${noteHtml}`;
}

function renderBrandHeader() {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
    <tr>
      <td style="padding:0 0 20px 0;border-bottom:1px solid ${COLOR.line};text-align:left;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
          <tr>
            <td align="center" valign="middle" width="28" height="28" style="width:28px;height:28px;border:1.5px solid ${COLOR.brand};border-radius:5px;text-align:center;vertical-align:middle;font-family:${FONT_SERIF};font-size:16px;font-weight:600;line-height:26px;color:${COLOR.brand};">木</td>
            <td valign="middle" style="padding:0 0 0 10px;font-family:${FONT_SERIF};font-size:19px;font-weight:600;line-height:1;letter-spacing:2px;color:${COLOR.ink};white-space:nowrap;">落木</td>
            <td valign="middle" style="padding:1px 0 0 8px;font-family:${FONT_SANS};font-size:11px;font-weight:500;line-height:1;letter-spacing:2.4px;color:${COLOR.muted};white-space:nowrap;">LUOMU</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`;
}

function renderFooter() {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin-top:28px;">
    <tr>
      <td style="padding:20px 0 0 0;border-top:1px solid ${COLOR.line};font-family:${FONT_SANS};font-size:13px;line-height:1.7;color:${COLOR.muted};">
        <p style="margin:0 0 4px 0;">这是落木商城自动发送的订单通知邮件，请勿直接回复。</p>
        <p style="margin:0 0 10px 0;">如需查看订单详情，请登录「商城 &rarr; 我的订单」。</p>
        <p style="margin:0;font-family:${FONT_SANS};font-size:12px;letter-spacing:1.8px;color:${COLOR.muted};">落木 &middot; LUOMU</p>
      </td>
    </tr>
  </table>`;
}

function renderSummaryPanel(innerHtml: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:20px 0 0 0;background-color:${COLOR.soft};border:1px solid ${COLOR.line};">
    <tr>
      <td class="lm-panel-pad" style="padding:18px 20px;">
        ${innerHtml}
      </td>
    </tr>
  </table>`;
}

function renderHeadingBlock(title: string, nickname: string | null, intro: string) {
  const greeting = nickname ? `${nickname}，您好。` : "您好。";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
    <tr>
      <td style="padding:24px 0 0 0;">
        <h1 class="lm-title" style="margin:0 0 14px 0;font-family:${FONT_SERIF};font-size:26px;font-weight:600;line-height:1.35;color:${COLOR.ink};letter-spacing:0.5px;">${escapeHtml(title)}</h1>
        <p style="margin:0 0 8px 0;font-family:${FONT_SANS};font-size:15px;line-height:1.65;color:${COLOR.ink};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(greeting)}</p>
        <p style="margin:0;font-family:${FONT_SANS};font-size:15px;line-height:1.65;color:${COLOR.inkSecondary};">${escapeHtml(intro)}</p>
      </td>
    </tr>
  </table>`;
}

function renderOrderNoHtml(orderNo: string | null) {
  return orderNo
    ? `<span style="font-family:${FONT_MONO};font-size:13px;line-height:1.6;color:${COLOR.ink};word-break:break-all;">${escapeHtml(orderNo)}</span>`
    : `<span style="color:${COLOR.muted};">暂未提供</span>`;
}

function renderPaymentBody(order: OrderEmailData, items: OrderEmailItem[]) {
  const nickname = cleanText(order.nickname);
  const orderNo = cleanText(order.orderNo);
  const isMock = cleanText(order.paymentMethod)?.toUpperCase() === "MOCK";
  const payableText = formatRmbCents(order.payableAmountCents) ?? "暂未提供";
  const paidTime = formatBeijingTime(order.paidAt) ?? "暂未提供";
  const intro = isMock
    ? "已收到您的模拟付款，订单已进入待发货状态。本次为课程演示流程，不会产生实际扣款。"
    : "已收到您的付款，订单已进入待发货状态。商家正在准备发货，发货后我们会再次邮件通知您。";

  const metaRows = [
    renderKeyValueRow("订单编号", renderOrderNoHtml(orderNo), { first: true, borderColor: COLOR.line }),
    renderKeyValueRow("付款时间", escapeHtml(paidTime), { borderColor: COLOR.line }),
    renderKeyValueRow("当前状态", "待发货", { borderColor: COLOR.line }),
    ...(isMock
      ? [renderKeyValueRow("支付方式", "模拟付款（未实际扣款）", { borderColor: COLOR.line })]
      : []),
  ].join("");

  const heroHtml = renderSummaryPanel(`
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
      <tr>
        <td style="padding:0 0 14px 0;border-bottom:1px solid ${COLOR.line};">
          <div style="font-family:${FONT_SANS};font-size:13px;line-height:1.4;color:${COLOR.muted};">${isMock ? "订单实付（模拟付款）" : "实付金额"}</div>
          <div style="margin-top:4px;font-family:${FONT_SANS};font-size:28px;font-weight:600;line-height:1.25;color:${formatRmbCents(order.payableAmountCents) ? COLOR.promo : COLOR.ink};font-variant-numeric:tabular-nums;letter-spacing:-0.3px;">${escapeHtml(payableText)}</div>
          ${isMock ? `<div style="margin-top:4px;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLOR.muted};">未产生实际扣款</div>` : ""}
        </td>
      </tr>
      <tr>
        <td style="padding:12px 0 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:0;">
            ${metaRows}
          </table>
        </td>
      </tr>
    </table>
  `);

  return [
    renderHeadingBlock("付款成功", nickname, intro),
    heroHtml,
    renderItemsSection("商品明细", items),
    renderCostSection("费用明细", order, {
      totalLabel: isMock ? "实付金额（模拟付款）" : "实付金额",
      highlightTotal: true,
      totalNote: isMock ? "课程演示流程，未产生实际扣款。" : null,
    }),
  ].join("");
}

function renderShipmentBody(order: OrderEmailData, items: OrderEmailItem[]) {
  const nickname = cleanText(order.nickname);
  const orderNo = cleanText(order.orderNo);
  const carrier = cleanText(order.shippingCarrier) ?? "暂未提供";
  const trackingNo = cleanText(order.trackingNo);
  const shippedTime = formatBeijingTime(order.shippedAt) ?? "暂未提供";
  const intro = "您的订单已发出，请留意查收。收到商品后，可在「商城 → 我的订单」中确认收货。";

  const trackingHtml = trackingNo
    ? `<span style="font-family:${FONT_MONO};font-size:17px;font-weight:600;line-height:1.5;letter-spacing:0.4px;color:${COLOR.ink};word-break:break-all;">${escapeHtml(trackingNo)}</span>`
    : `<span style="font-family:${FONT_SANS};font-size:15px;color:${COLOR.muted};">暂未提供</span>`;

  const metaRows = [
    renderKeyValueRow("订单编号", renderOrderNoHtml(orderNo), { first: true, borderColor: COLOR.line }),
    renderKeyValueRow("发货时间", escapeHtml(shippedTime), { borderColor: COLOR.line }),
  ].join("");

  const logisticsHtml = renderSummaryPanel(`
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
      <tr>
        <td style="padding:0 0 14px 0;border-bottom:1px solid ${COLOR.line};">
          <div style="font-family:${FONT_SANS};font-size:13px;line-height:1.4;color:${COLOR.muted};">物流公司</div>
          <div style="margin-top:2px;font-family:${FONT_SANS};font-size:16px;font-weight:600;line-height:1.5;color:${COLOR.ink};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(carrier)}</div>
          <div style="margin-top:12px;font-family:${FONT_SANS};font-size:13px;line-height:1.4;color:${COLOR.muted};">运单号（可长按或选中完整复制）</div>
          <div style="margin-top:3px;">${trackingHtml}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:12px 0 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:0;">
            ${metaRows}
          </table>
        </td>
      </tr>
    </table>
  `);

  const address = normalizeAddress(order.address);
  const recipientName = cleanText(address?.recipientName);
  const phone = cleanText(address?.phone);
  const regionDetail = [address?.province, address?.city, address?.district, address?.detail]
    .map((part) => cleanText(part))
    .filter((part): part is string => part !== null)
    .join(" ");

  const addressRows: string[] = [];
  if (recipientName) {
    addressRows.push(
      renderKeyValueRow("收件人", escapeHtml(recipientName), { first: addressRows.length === 0 }),
    );
  }
  if (phone) {
    addressRows.push(
      renderKeyValueRow("联系电话", escapeHtml(phone), {
        first: addressRows.length === 0,
        valueStyle: `font-family:${FONT_MONO};font-size:13px;word-break:break-all;`,
      }),
    );
  }
  if (regionDetail) {
    addressRows.push(
      renderKeyValueRow("收货地址", escapeHtml(regionDetail), { first: addressRows.length === 0 }),
    );
  }

  const addressSection = `${renderSectionHeading("收货信息")}
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:10px 0 0 0;">
    ${
      addressRows.length > 0
        ? addressRows.join("")
        : `<tr><td style="padding:4px 0 8px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLOR.muted};">暂未提供</td></tr>`
    }
  </table>`;

  const reminderHtml = `<p style="margin:20px 0 0 0;font-family:${FONT_SANS};font-size:14px;line-height:1.65;color:${COLOR.inkSecondary};">收到商品并核对无误后，请前往「商城 &rarr; 我的订单」打开本单并确认收货。</p>`;

  return [
    renderHeadingBlock("订单已发货", nickname, intro),
    logisticsHtml,
    renderItemsSection("商品明细", items),
    addressSection,
    renderCostSection("订单金额", order, {
      totalLabel: "本单实付",
      highlightTotal: true,
    }),
    reminderHtml,
  ].join("");
}

function renderDeliveryBody(order: OrderEmailData, items: OrderEmailItem[]) {
  const nickname = cleanText(order.nickname);
  const orderNo = cleanText(order.orderNo);
  const completedTime = formatBeijingTime(order.completedAt) ?? "暂未提供";
  const payableText = formatRmbCents(order.payableAmountCents) ?? "暂未提供";
  const totalSpentText = formatRmbCents(order.totalSpentCents) ?? "暂未提供";
  const tierLabel = formatMemberTier(order.memberTier) ?? "暂未提供";
  const intro = "您已确认收货，本单交易已完成。感谢您在落木选购。";

  const metricsRows = [
    renderCostRow("本单实付", payableText, {
      color: formatRmbCents(order.payableAmountCents) ? COLOR.promo : COLOR.muted,
      bold: true,
      fontSize: "16px",
      paddingTop: "0",
      paddingBottom: "10px",
    }),
    renderCostRow("累计实付（含本单）", totalSpentText, {
      color: formatRmbCents(order.totalSpentCents) ? COLOR.ink : COLOR.muted,
      bold: true,
      fontSize: "15px",
      paddingTop: "10px",
      paddingBottom: "10px",
      borderTop: `1px solid ${COLOR.line}`,
    }),
    renderCostRow("当前会员等级", tierLabel, {
      color: formatMemberTier(order.memberTier) ? COLOR.ink : COLOR.muted,
      bold: true,
      fontSize: "15px",
      paddingTop: "10px",
      paddingBottom: "14px",
      borderTop: `1px solid ${COLOR.line}`,
    }),
  ].join("");

  const metaRows = [
    renderKeyValueRow("订单编号", renderOrderNoHtml(orderNo), { first: true, borderColor: COLOR.line }),
    renderKeyValueRow("确认收货", escapeHtml(completedTime), { borderColor: COLOR.line }),
  ].join("");

  const summaryHtml = renderSummaryPanel(`
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
      <tr>
        <td style="padding:0 0 8px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.4;color:${COLOR.muted};">收货与会员结果</td>
      </tr>
      <tr>
        <td style="padding:0;border-bottom:1px solid ${COLOR.line};">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:0;">
            ${metricsRows}
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:12px 0 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:0;">
            ${metaRows}
          </table>
        </td>
      </tr>
    </table>
  `);

  const reviewReminder = `<p style="margin:20px 0 0 0;font-family:${FONT_SANS};font-size:14px;line-height:1.65;color:${COLOR.inkSecondary};">如需记录使用感受，可前往「商城 &rarr; 我的订单」进入本单详情为商品发表评价。</p>`;

  return [
    renderHeadingBlock("已确认收货", nickname, intro),
    summaryHtml,
    renderItemsSection("商品摘要", items),
    renderCostSection("本单金额", order, {
      totalLabel: "本单实付",
      highlightTotal: true,
    }),
    reviewReminder,
  ].join("");
}

export function renderOrderEmail(
  type: OrderEmailType,
  order: OrderEmailData,
  items: OrderEmailItem[],
): string {
  const subject = orderEmailSubjects[type];
  const preheader = buildOrderEmailPreheader(type, order);
  const content =
    type === "PAYMENT_RECEIPT"
      ? renderPaymentBody(order, items)
      : type === "SHIPMENT_CONFIRM"
        ? renderShipmentBody(order, items)
        : renderDeliveryBody(order, items);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(subject)}</title>
<style type="text/css">
  body, table, td, p, h1 { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  body { margin: 0 !important; padding: 0 !important; width: 100% !important; background-color: ${COLOR.page}; }
  .lm-preheader { display: none !important; visibility: hidden !important; opacity: 0 !important; color: ${COLOR.page} !important; height: 0 !important; width: 0 !important; max-height: 0 !important; max-width: 0 !important; overflow: hidden !important; mso-hide: all !important; font-size: 0 !important; line-height: 0 !important; }
  @media only screen and (max-width: 620px) {
    .lm-outer-pad { padding: 12px 8px !important; }
    .lm-card-pad { padding: 22px 16px !important; }
    .lm-panel-pad { padding: 16px 14px !important; }
    .lm-title { font-size: 24px !important; }
    .lm-kv-label { width: 60px !important; padding-right: 10px !important; font-size: 13px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${COLOR.page};color:${COLOR.ink};font-family:${FONT_SANS};">
  <div class="lm-preheader" style="display:none;visibility:hidden;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:${COLOR.page};">${escapeHtml(preheader)}${"&zwnj;&nbsp;".repeat(24)}</div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${COLOR.page}" style="width:100%;border-collapse:collapse;background-color:${COLOR.page};margin:0;padding:0;">
    <tr>
      <td class="lm-outer-pad" align="center" valign="top" style="padding:28px 16px;">
        <!--[if mso]>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center">
        <tr><td>
        <![endif]-->
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" bgcolor="${COLOR.surface}" style="width:100%;max-width:600px;table-layout:fixed;border-collapse:collapse;background-color:${COLOR.surface};border:1px solid ${COLOR.line};margin:0 auto;">
          <tr>
            <td class="lm-card-pad" style="padding:30px 32px;text-align:left;font-family:${FONT_SANS};color:${COLOR.ink};">
              ${renderBrandHeader()}
              ${content}
              ${renderFooter()}
            </td>
          </tr>
        </table>
        <!--[if mso]>
        </td></tr>
        </table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}
