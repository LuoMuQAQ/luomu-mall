import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import {
  buildOrderEmailPreheader,
  formatBeijingTime,
  formatMemberTier,
  formatRmbCents,
  orderEmailSubjects,
  renderOrderEmail,
} from "../src/services/orderEmailTemplate.ts";

const sampleLampOrder = {
  orderNo: "LMEA04C873124D9DA4BD5CE56D",
  nickname: "松间",
  paymentMethod: "MOCK",
  subtotalCents: 29400,
  couponCode: "WELCOME20",
  couponDiscountCents: 2000,
  memberDiscountCents: 0,
  shippingFeeCents: 0,
  payableAmountCents: 27400,
  paidAt: new Date("2026-12-30T12:16:11.000Z"),
  shippedAt: new Date("2026-12-30T12:16:35.000Z"),
  completedAt: new Date("2026-12-30T12:16:58.000Z"),
  shippingCarrier: "模拟物流",
  trackingNo: "LMTEST202612302012",
  address: {
    recipientName: "松间",
    phone: "00000000000",
    province: "广东省",
    city: "广州市",
    district: "天河区",
    detail: "课程演示区 1 号楼 101 室（虚拟地址，请勿配送）",
  },
  memberTier: "BRONZE",
  totalSpentCents: 27400,
};

const sampleLampItems = [
  {
    title: "晨光调光台灯",
    spec: "米白",
    quantity: 1,
    unitPriceCents: 29400,
    subtotalCents: 29400,
  },
];

function assertEmailCompatibility(html, label) {
  assert.ok(html.startsWith("<!DOCTYPE html>"), `${label}: 缺少 DOCTYPE`);
  assert.match(html, /<meta charset="utf-8">/i, `${label}: 缺少 UTF-8 meta`);
  assert.match(html, /role="presentation"/, `${label}: 布局表格缺少 presentation 语义`);
  for (const forbidden of [
    "var(--",
    "<link ",
    "@font-face",
    "<img ",
    "<script",
    "<svg",
    "display:flex",
    "display: flex",
    "display:grid",
    "display: grid",
    "linear-gradient",
    "radial-gradient",
    "border-radius:999",
    "mall.luomuqaq.com",
    "<button",
    "<a ",
  ]) {
    assert.ok(!html.toLowerCase().includes(forbidden.toLowerCase()), `${label}: 不应包含 ${forbidden}`);
  }
  assert.ok(!/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(html), `${label}: 不应硬编码 IP 地址`);
  for (const required of ["#f8f7f4", "#28271f", "#666459", "#e7e6df", "#784535", "#a0412e", "落木", "LUOMU", "木"]) {
    assert.ok(html.includes(required), `${label}: 缺少设计要素 ${required}`);
  }
  assert.ok(html.includes("落木商城自动发送的订单通知邮件"), `${label}: 缺少自动通知页脚`);
  assert.ok(html.includes("商城 &rarr; 我的订单"), `${label}: 缺少查看路径`);
  // 严禁内联 style="..." 中出现未转义双引号导致属性提前截断（例如 font-family:"PingFang SC"）。
  assert.ok(!/style="[^"]*font-family:\s*$/m.test(html), `${label}: style 属性疑似被双引号截断`);
  assert.ok(!/font-family:"/.test(html), `${label}: style 内 font-family 不得使用双引号`);
  const styleTokens = [...html.matchAll(/\bstyle="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(styleTokens.length > 10, `${label}: 应包含完整内联样式`);
  for (const style of styleTokens) {
    assert.ok(!style.endsWith(":"), `${label}: 存在被截断的 style 属性 "${style}"`);
  }
}

function assertNoInternalLeakage(html, label) {
  assert.ok(!/\b(BRONZE|SILVER|GOLD|PLATINUM)\b/.test(html), `${label}: 不应暴露内部会员枚举`);
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(html), `${label}: 不应暴露原始 ISO 时间`);
  assert.ok(!html.includes("Invalid Date"), `${label}: 不应出现 Invalid Date`);
  // 检查正文文本节点里不出现字面 null / undefined（HTML 样式或属性外）。
  const visibleText = html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
  assert.ok(!/\b(null|undefined)\b/.test(visibleText), `${label}: 可见文本不应出现 null/undefined`);
}

function extractPreheader(html) {
  const match = html.match(/class="lm-preheader"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(match, "应包含收件箱摘要容器");
  return match[1].replace(/&zwnj;|&nbsp;/g, "").trim();
}

test("北京时间格式化精确到秒，正确处理跨日跨年且不依赖宿主机时区", () => {
  assert.equal(formatBeijingTime("2026-12-30T12:16:58.000Z"), "2026-12-30 20:16:58（北京时间）");
  assert.equal(formatBeijingTime(new Date("2026-12-30T12:16:58.000Z")), "2026-12-30 20:16:58（北京时间）");
  // 跨日（午夜 00:xx 不得显示 24:xx）
  assert.equal(formatBeijingTime("2026-12-30T16:30:05.000Z"), "2026-12-31 00:30:05（北京时间）");
  // 跨年
  assert.equal(formatBeijingTime("2026-12-31T16:00:00.000Z"), "2027-01-01 00:00:00（北京时间）");
  // 异常或缺失输入
  for (const invalid of [null, undefined, "", "not-a-date", new Date(NaN), Number.NaN, Infinity]) {
    assert.equal(formatBeijingTime(invalid), null);
  }
  // 在不同 TZ 环境变量下保持一致，且不重复加八小时
  const templateUrl = new URL("../src/services/orderEmailTemplate.ts", import.meta.url).href;
  for (const tz of ["UTC", "America/New_York", "Asia/Shanghai"]) {
    const out = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { formatBeijingTime } from ${JSON.stringify(templateUrl)}; console.log(JSON.stringify([formatBeijingTime("2026-12-30T12:16:58.000Z"), formatBeijingTime("2026-12-31T16:00:00.000Z")]));`,
      ],
      { env: { ...process.env, TZ: tz }, encoding: "utf8" },
    ).trim();
    assert.deepEqual(
      JSON.parse(out),
      ["2026-12-30 20:16:58（北京时间）", "2027-01-01 00:00:00（北京时间）"],
      `TZ=${tz}`,
    );
  }
});

test("会员等级与金额格式化安全处理正常值、大整数和未知值", () => {
  assert.equal(formatMemberTier("BRONZE"), "青铜会员");
  assert.equal(formatMemberTier("silver"), "白银会员");
  assert.equal(formatMemberTier(" GOLD "), "黄金会员");
  for (const invalid of ["PLATINUM", "toString", "__proto__", "constructor", "", "  ", null, undefined]) {
    assert.equal(formatMemberTier(invalid), null);
  }
  assert.equal(formatRmbCents(0), "¥0.00");
  assert.equal(formatRmbCents(27400), "¥274.00");
  assert.equal(formatRmbCents(1234567), "¥12,345.67");
  assert.equal(formatRmbCents("29400"), "¥294.00");
  assert.equal(formatRmbCents(9007199254740993n), "¥90,071,992,547,409.93");
  for (const invalid of [null, undefined, "", "12.5", 12.5, Number.NaN, Infinity]) {
    assert.equal(formatRmbCents(invalid), null);
  }
});

test("主题保留既有文案，收件箱摘要不含姓名、电话、地址或完整运单号", () => {
  assert.deepEqual(orderEmailSubjects, {
    PAYMENT_RECEIPT: "落木订单付款成功",
    SHIPMENT_CONFIRM: "落木订单已发货",
    DELIVERY_CONFIRM: "落木订单已确认收货",
  });
  for (const type of ["PAYMENT_RECEIPT", "SHIPMENT_CONFIRM", "DELIVERY_CONFIRM"]) {
    const preheader = buildOrderEmailPreheader(type, sampleLampOrder);
    for (const secret of [
      sampleLampOrder.nickname,
      sampleLampOrder.address.recipientName,
      sampleLampOrder.address.phone,
      sampleLampOrder.address.detail,
      sampleLampOrder.trackingNo,
      sampleLampOrder.shippingCarrier,
    ]) {
      assert.ok(!preheader.includes(secret), `${type} 摘要不应包含 ${secret}`);
    }
    const html = renderOrderEmail(type, sampleLampOrder, sampleLampItems);
    assert.equal(extractPreheader(html), preheader);
  }
});

test("三封例单邮件结构、内容层级、兼容性和非泄露校验", () => {
  const payHtml = renderOrderEmail("PAYMENT_RECEIPT", sampleLampOrder, sampleLampItems);
  assertEmailCompatibility(payHtml, "PAYMENT_RECEIPT");
  assertNoInternalLeakage(payHtml, "PAYMENT_RECEIPT");
  for (const expected of [
    "付款成功",
    "松间，您好。",
    "LMEA04C873124D9DA4BD5CE56D",
    "晨光调光台灯",
    "米白",
    "× 1".replace("×", "&times;"),
    "¥294.00",
    "WELCOME20",
    "−¥20.00",
    "免运费",
    "¥274.00",
    "2026-12-30 20:16:11（北京时间）",
    "待发货",
    "模拟付款",
    "未产生实际扣款",
  ]) {
    assert.ok(payHtml.includes(expected), `付款邮件缺少 ${expected}`);
  }
  assert.ok(!payHtml.includes(sampleLampOrder.address.detail), "付款邮件不应包含收货地址");
  assert.ok(!payHtml.includes(sampleLampOrder.address.phone), "付款邮件不应包含电话");

  const shipHtml = renderOrderEmail("SHIPMENT_CONFIRM", sampleLampOrder, sampleLampItems);
  assertEmailCompatibility(shipHtml, "SHIPMENT_CONFIRM");
  assertNoInternalLeakage(shipHtml, "SHIPMENT_CONFIRM");
  for (const expected of [
    "订单已发货",
    "模拟物流",
    "LMTEST202612302012",
    "2026-12-30 20:16:35（北京时间）",
    "00000000000",
    "课程演示区 1 号楼 101 室",
    "确认收货",
  ]) {
    assert.ok(shipHtml.includes(expected), `发货邮件缺少 ${expected}`);
  }
  assert.ok(
    shipHtml.indexOf("LMTEST202612302012") < shipHtml.indexOf("商品明细"),
    "发货邮件物流信息应位于商品明细之前",
  );
  assert.ok(
    shipHtml.indexOf("模拟物流") < shipHtml.indexOf("商品明细"),
    "发货邮件物流公司应位于商品明细之前",
  );

  const upgradedOrder = {
    ...sampleLampOrder,
    totalSpentCents: 81900,
    memberTier: "SILVER",
  };
  const deliverHtml = renderOrderEmail("DELIVERY_CONFIRM", upgradedOrder, sampleLampItems);
  assertEmailCompatibility(deliverHtml, "DELIVERY_CONFIRM");
  assertNoInternalLeakage(deliverHtml, "DELIVERY_CONFIRM");
  for (const expected of [
    "已确认收货",
    "本单实付",
    "¥274.00",
    "累计实付（含本单）",
    "¥819.00",
    "白银会员",
    "2026-12-30 20:16:58（北京时间）",
    "评价",
  ]) {
    assert.ok(deliverHtml.includes(expected), `收货邮件缺少 ${expected}`);
  }
  assert.ok(!deliverHtml.includes(sampleLampOrder.address.detail), "收货邮件不应包含收货地址");
  assert.ok(!deliverHtml.includes("98 折"), "收货邮件不应虚构或承诺额外权益文案");

  // 三个会员等级均正确映射
  for (const [tier, label] of [
    ["BRONZE", "青铜会员"],
    ["SILVER", "白银会员"],
    ["GOLD", "黄金会员"],
  ]) {
    const html = renderOrderEmail("DELIVERY_CONFIRM", { ...sampleLampOrder, memberTier: tier }, sampleLampItems);
    assert.ok(html.includes(label), `${tier} 应显示为 ${label}`);
    assertNoInternalLeakage(html, `DELIVERY_CONFIRM-${tier}`);
  }
});

test("缺失字段、多商品、超长中英文和特殊字符均安全转义与兜底", () => {
  const xss = `林 & 陈 <script>alert("x")</script> 'test'`;
  const longCode = "TRACK-" + "A9B8C7D6E5F4".repeat(5);
  const edgeOrder = {
    orderNo: null,
    nickname: xss,
    paymentMethod: null,
    subtotalCents: null,
    couponCode: `COUPON<"&'>`,
    couponDiscountCents: 1500,
    memberDiscountCents: 618,
    shippingFeeCents: 1200,
    payableAmountCents: null,
    paidAt: "invalid-date",
    shippedAt: undefined,
    completedAt: null,
    shippingCarrier: `顺丰 <速运> & Co.`,
    trackingNo: longCode,
    address: JSON.stringify({
      recipientName: xss,
      phone: "138<0000>0000",
      province: "浙江省",
      city: null,
      district: "",
      detail: `VeryLongEnglishStreetNameWithoutSpaces${"X".repeat(40)} <b>1808</b>`,
    }),
    memberTier: "UNKNOWN_TIER",
    totalSpentCents: null,
  };
  const edgeItems = [
    { title: xss, spec: `橡木 / <米白>`, quantity: 3, unitPriceCents: 12000, subtotalCents: 36000 },
    { title: "长商品名称".repeat(12), spec: "", quantity: 1, unitPriceCents: 8900, subtotalCents: 8900 },
    { title: null, spec: null, quantity: null, unitPriceCents: null, subtotalCents: null },
  ];

  for (const type of ["PAYMENT_RECEIPT", "SHIPMENT_CONFIRM", "DELIVERY_CONFIRM"]) {
    const html = renderOrderEmail(type, edgeOrder, edgeItems);
    assertEmailCompatibility(html, `edge-${type}`);
    assertNoInternalLeakage(html, `edge-${type}`);
    assert.ok(html.includes("暂未提供"), `${type}: 缺失字段应显示暂未提供`);
    assert.ok(!html.includes(`<script>alert("x")</script>`), `${type}: 必须转义 script`);
    assert.ok(!html.includes(`<b>1808</b>`), `${type}: 必须转义地址标签`);
    assert.ok(html.includes("&lt;script&gt;"), `${type}: 应包含转义后文本`);
    assert.ok(html.includes("单价 ¥120.00"), `${type}: 多件商品应显示单价`);
    assert.ok(html.includes("未命名商品"), `${type}: 空商品名应安全兜底`);
    assert.ok(html.includes("−¥15.00"), `${type}: 应显示优惠券金额`);
    assert.ok(html.includes("−¥6.18"), `${type}: 应显示会员折扣金额`);
    assert.ok(html.includes("¥12.00"), `${type}: 应显示实际运费`);
    if (type === "PAYMENT_RECEIPT") {
      assert.ok(!html.includes("模拟付款"), "非 MOCK 方式不应显示模拟付款");
    }
    if (type === "SHIPMENT_CONFIRM") {
      assert.ok(html.includes(longCode), "应完整保留长运单号以便复制");
      assert.ok(html.includes("顺丰 &lt;速运&gt; &amp; Co."));
      assert.ok(html.includes("138&lt;0000&gt;0000"));
    }
  }

  // 非法 JSON 地址字符串也不抛错
  const brokenAddr = renderOrderEmail("SHIPMENT_CONFIRM", { ...edgeOrder, address: "{broken" }, []);
  assertNoInternalLeakage(brokenAddr, "broken-address");
  assert.ok(brokenAddr.includes("暂无商品明细"));
  assert.ok(brokenAddr.includes("暂未提供"));
});
