import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml } from "../src/utils/html.ts";
import { calculateTotals, memberTierFor } from "../src/utils/money.ts";

test("整数金额按优惠券、会员折扣的顺序计算", () => {
  const coupon = { discountType: "PERCENT", discountValue: 5, minOrderCents: 29900, maxDiscountCents: 1200 };
  assert.deepEqual(calculateTotals(34999, "SILVER", coupon), {
    subtotalCents: 34999, couponDiscountCents: 1200, memberDiscountCents: 675, shippingFeeCents: 0, payableAmountCents: 33124,
  });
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
