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
import {
  formatRatePer100Views,
  noViewDataHint,
  rateMetricLabel,
  rateMetricShortLabel,
  rateMetricUnit,
  ratePer100Views,
  ratePer100ViewsExplain,
} from "../../client/src/lib/reportMetric.ts";
import { reportCsvHeader, reportCsvRows } from "../src/utils/reportCsv.ts";
import { isCategoryReferenceError } from "../src/routes/admin-catalog.ts";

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

test("每百次详情浏览支付订单数：2 笔/1 次→200 笔、0 笔/5 次→0、3 笔/0 次→无可用比值", () => {
  assert.equal(ratePer100Views(2, 1), 200);
  assert.equal(formatRatePer100Views(2, 1), "200 笔");
  assert.equal(ratePer100Views(0, 5), 0);
  assert.equal(formatRatePer100Views(0, 5), "0 笔");
  assert.equal(ratePer100Views(3, 0), null);
  assert.equal(formatRatePer100Views(3, 0), "—");
  assert.equal(noViewDataHint, "暂无详情浏览数据");
  assert.equal(rateMetricLabel, "每百次详情浏览支付订单数");
  assert.equal(rateMetricShortLabel, "支付订单 / 百次浏览");
  assert.equal(rateMetricUnit, "笔");
  // 不截断大于 100 的值；精度与服务端 percent() 一致，保留两位小数。
  assert.equal(formatRatePer100Views(5, 1), "500 笔");
  assert.equal(formatRatePer100Views(1, 211), "0.47 笔");
  assert.equal(formatRatePer100Views(17, 310), "5.48 笔");
  for (const phrase of ["已支付订单数 ÷ 商品详情浏览次数 × 100", "独立统计", "可能大于 100", "不是独立访客转化率", "暂无详情浏览数据"]) {
    assert.ok(ratePer100ViewsExplain.includes(phrase), phrase);
  }
});

test("报表 CSV 区分指标与分类来源，估算/未归类/缺快照口径同时写入列与说明行", () => {
  assert.deepEqual(reportCsvHeader, [
    "类型",
    "名称或日期",
    "实付金额（分）",
    "已支付订单",
    "销量",
    "估算毛利（分）",
    "详情浏览次数",
    "每百次浏览支付订单（笔）/ 品类贡献（%）",
    "分类来源",
    "其中估算金额（分）",
  ]);
  assert.equal(reportCsvHeader.length, 10);
  assert.ok(!reportCsvHeader.includes("转化率或占比（%）"));
  assert.ok(!reportCsvHeader.includes("浏览量"));
  const report = {
    range: { from: "2026-12-01", to: "2026-12-02" },
    overview: { gmvCents: 1000, paidOrders: 3, productViews: 0, conversionPct: 0 },
    daily: [{ date: "2026-12-01", gmvCents: 1000, paidOrders: 1 }],
    products: [
      { title: "有浏览无支付", gmvCents: 500, paidOrders: 0, soldQty: 0, grossProfitCents: 0, viewCount: 5, conversionPct: 0 },
      { title: "有支付无浏览", gmvCents: 500, paidOrders: 3, soldQty: 3, grossProfitCents: 100, viewCount: 0, conversionPct: 0 },
      { title: "正常比值", gmvCents: 400, paidOrders: 2, soldQty: 2, grossProfitCents: 50, viewCount: 1, conversionPct: 200 },
    ],
    categories: [
      { categoryId: 1, name: "数码办公", gmvCents: 600, sharePct: 60, source: "PAYMENT", sourceLabel: "付款时快照", estimatedGmvCents: 0 },
      { categoryId: 2, name: "迁移旧类", gmvCents: 300, sharePct: 30, source: "MIGRATION_ESTIMATE", sourceLabel: "迁移估算", estimatedGmvCents: 300 },
      { categoryId: null, name: "缺少分类快照", gmvCents: 100, sharePct: 10, source: "MISSING", sourceLabel: "缺少快照", estimatedGmvCents: 0 },
    ],
    categoryBasis: {
      note: "品类归属按付款时一级分类快照固定；迁移补录按迁移时分类估算；缺少快照仍计入总额。",
      actualGmvCents: 600,
      estimatedGmvCents: 300,
      unclassifiedGmvCents: 0,
      missingSnapshotGmvCents: 100,
      estimatedItemCount: 1,
      unclassifiedItemCount: 0,
      missingSnapshotItemCount: 1,
    },
  };
  const rows = reportCsvRows(report);
  assert.equal(rows.length, 9);
  assert.deepEqual(rows[0], ["汇总", "2026-12-01 至 2026-12-02", 1000, 3, null, null, 0, null, null, null]);
  assert.deepEqual(rows[1], ["每日", "2026-12-01", 1000, 1, null, null, null, null, null, null]);
  assert.deepEqual(rows[2], ["商品", "有浏览无支付", 500, 0, 0, 0, 5, 0, null, null]);
  assert.deepEqual(rows[3], ["商品", "有支付无浏览", 500, 3, 3, 100, 0, null, null, null]);
  assert.deepEqual(rows[4], ["商品", "正常比值", 400, 2, 2, 50, 1, 200, null, null]);
  assert.deepEqual(rows[5], ["分类", "数码办公", 600, null, null, null, null, 60, "付款时快照", 0]);
  assert.deepEqual(rows[6], ["分类", "迁移旧类", 300, null, null, null, null, 30, "迁移估算", 300]);
  assert.deepEqual(rows[7], ["分类", "缺少分类快照", 100, null, null, null, null, 10, "缺少快照", 0]);
  assert.equal(rows[8][0], "口径");
  for (const phrase of ["付款时一级分类快照", "迁移估算", "缺少快照", "迁移估算 300 分（1 项）", "缺少快照 100 分（1 项）"]) {
    assert.ok(rows[8][1].includes(phrase), phrase);
  }
  const csv = csvText(reportCsvHeader, rows);
  assert.ok(csv.includes('"汇总","2026-12-01 至 2026-12-02","1000","3","","","0","","",""'));
  assert.ok(csv.includes('"商品","有浏览无支付","500","0","0","0","5","0","",""'));
  assert.ok(csv.includes('"商品","有支付无浏览","500","3","3","100","0","","",""'));
  assert.ok(csv.includes('"分类","数码办公","600","","","","","60","付款时快照","0"'));
  assert.ok(csv.includes('"分类","迁移旧类","300","","","","","30","迁移估算","300"'));
  assert.ok(csv.includes('"口径"'));
});

test("分类外键冲突统一识别 ER_ROW_IS_REFERENCED 两种驱动代码", () => {
  for (const code of ["ER_ROW_IS_REFERENCED", "ER_ROW_IS_REFERENCED_2"]) {
    const error = Object.assign(new Error("foreign key"), { code });
    assert.equal(isCategoryReferenceError(error), true, code);
  }
  for (const value of [null, undefined, new Error("other"), Object.assign(new Error("x"), { code: "ER_DUP_ENTRY" })]) {
    assert.equal(isCategoryReferenceError(value), false);
  }
});
