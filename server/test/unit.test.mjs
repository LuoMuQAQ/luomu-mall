import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml } from "../src/utils/html.ts";
import { csvText } from "../src/utils/csv.ts";
import { canonicalJson } from "../src/utils/canonical.ts";
import { calculateTotals, memberTierFor } from "../src/utils/money.ts";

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
