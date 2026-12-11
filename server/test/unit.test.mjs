import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml } from "../src/utils/html.ts";
import { csvText } from "../src/utils/csv.ts";
import { canonicalJson } from "../src/utils/canonical.ts";
import { calculateTotals, memberTierFor } from "../src/utils/money.ts";
import {
  isCartRefreshCurrent,
  resolveCartRefresh,
} from "../../client/src/lib/sessionScope.ts";

test("整数金额按优惠券、会员折扣的顺序计算", () => {
  const coupon = { discountType: "PERCENT", discountValue: 5, minOrderCents: 29900, maxDiscountCents: 1200 };
  assert.deepEqual(calculateTotals(34999, "SILVER", coupon), {
    subtotalCents: 34999, couponDiscountCents: 1200, memberDiscountCents: 675, shippingFeeCents: 0, payableAmountCents: 33124,
  });
  // 同费率、同门槛、不同最高减免上限在高额订单下实际优惠不同
  const lowCap = { discountType: "PERCENT", discountValue: 5, minOrderCents: 29900, maxDiscountCents: 1500 };
  const highCap = { discountType: "PERCENT", discountValue: 5, minOrderCents: 29900, maxDiscountCents: 5000 };
  assert.equal(calculateTotals(80000, "BRONZE", lowCap).couponDiscountCents, 1500);
  assert.equal(calculateTotals(80000, "BRONZE", highCap).couponDiscountCents, 4000);
  assert.equal(calculateTotals(100, "GOLD", coupon).couponDiscountCents, 0);
  assert.equal(calculateTotals(100, "GOLD", { discountType: "FIXED", discountValue: 300, minOrderCents: 0, maxDiscountCents: null }).payableAmountCents, 0);
  assert.equal(calculateTotals(Number.MAX_SAFE_INTEGER, "GOLD").memberDiscountCents, Number(BigInt(Number.MAX_SAFE_INTEGER) / 20n));
});

test("会员金额达到门槛即升级", () => {
  assert.deepEqual([49999, 50000, 199999, 200000].map(memberTierFor), ["BRONZE", "SILVER", "SILVER", "GOLD"]);
});

test("邮件动态文本正确转义", () => {
  assert.equal(escapeHtml('陈 & 林 <收货> "A" \'B\''), "陈 &amp; 林 &lt;收货&gt; &quot;A&quot; &#39;B&#39;");
});

test("规格 JSON 规范化忽略字段顺序但保留内容差异", () => {
  const left = canonicalJson({ 材质: "铝合金", 颜色: "岩灰", 尺寸: { 宽度: 10, 高度: 2 } });
  const right = canonicalJson('{"尺寸":{"高度":2,"宽度":10},"颜色":"岩灰","材质":"铝合金"}');
  assert.equal(left, right);
  assert.notEqual(left, canonicalJson({ 颜色: "墨黑", 材质: "铝合金", 尺寸: { 宽度: 10, 高度: 2 } }));
  assert.notEqual(left, canonicalJson({ 颜色: "岩灰", 材质: "铝合金", 尺寸: { 宽度: 11, 高度: 2 } }));
  assert.equal(left, '{"尺寸":{"宽度":10,"高度":2},"材质":"铝合金","颜色":"岩灰"}');
});

test("CSV 有 UTF-8 BOM，并把文本按字面值导出", () => {
  const csv = csvText(["名称", "金额"], [[' =报表,"归档"', -10], ["正常文本", 0], ["\t备注", null]]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /"' =报表,""归档""","-10"/);
  assert.match(csv, /"'\t备注",""/);
});

const currentCartScope = {
  generation: 3,
  currentGeneration: 3,
  request: 7,
  currentRequest: 7,
  aborted: false,
};

test("购物袋刷新只在会话、请求序号与取消状态都仍匹配时才生效", () => {
  assert.equal(isCartRefreshCurrent(currentCartScope), true);
  assert.equal(isCartRefreshCurrent({ ...currentCartScope, aborted: true }), false);
  assert.equal(isCartRefreshCurrent({ ...currentCartScope, generation: 2 }), false);
  assert.equal(isCartRefreshCurrent({ ...currentCartScope, request: 6 }), false);
  assert.equal(
    resolveCartRefresh(currentCartScope, { ok: true }),
    "apply",
  );
});

test("旧会话或已被取代的购物袋响应不改角标也不退出", () => {
  const items = { ok: true };
  const unauthorized = { ok: false, status: 401, code: "AUTH_REQUIRED" };
  for (const scope of [
    { ...currentCartScope, generation: 2 },
    { ...currentCartScope, request: 6 },
    { ...currentCartScope, aborted: true },
  ]) {
    assert.equal(resolveCartRefresh(scope, items), "ignore");
    assert.equal(resolveCartRefresh(scope, unauthorized), "ignore");
  }
});

test("当前会话真实 401 走登录失效，其余错误不退出", () => {
  assert.equal(
    resolveCartRefresh(currentCartScope, { ok: false, status: 401, code: "AUTH_REQUIRED" }),
    "signout",
  );
  for (const settled of [
    { ok: false, status: 401, code: "SESSION_EXPIRED" },
    { ok: false, status: 401 },
    { ok: false, status: 403, code: "FORBIDDEN" },
    { ok: false, status: 500 },
    { ok: false, status: 503, code: "INTERNAL_ERROR" },
    { ok: false },
  ]) {
    assert.equal(resolveCartRefresh(currentCartScope, settled), "ignore");
  }
});
