/**
 * 后台经营报表统一口径：每百次详情浏览支付订单数。
 *
 * 服务端 conversionPct 的字段名与数值含义保持不变（已支付订单 ÷ 商品详情浏览 × 100），
 * 这里只把同一个比值换一种表达与单位，并明确「没有分母」时的状态，供概览与销售排行共用。
 * 比值不做上限截断：订单可能不经过商品详情页产生，大于 100 是正常结果。
 */

/** 概览指标名、排行表头简写与单位，概览与表格共用。 */
export const rateMetricLabel = "每百次详情浏览支付订单数";
export const rateMetricShortLabel = "支付订单 / 百次浏览";
export const rateMetricUnit = "笔";
/** 分母为 0 时的说明：不显示 0，避免把「没有数据」读成「转化很差」。 */
export const noViewDataHint = "暂无详情浏览数据";

/**
 * 已支付订单 ÷ 商品详情浏览次数 × 100。
 * 保留两位小数，与服务端 report.service.ts 的 percent() 计算方式完全一致；
 * 详情浏览为 0 时没有可用分母，返回 null（展示为「—」）。
 */
export function ratePer100Views(paidOrders: number, viewCount: number): number | null {
  if (!(viewCount > 0)) return null;
  return Math.round((paidOrders / viewCount) * 10000) / 100;
}

const decimal = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

/** 拆成数值与单位，便于概览沿用「数字 + 小号单位」的既有排版。 */
export function ratePer100ViewsParts(
  paidOrders: number,
  viewCount: number,
): { value: string; unit: string } | null {
  const rate = ratePer100Views(paidOrders, viewCount);
  return rate === null ? null : { value: decimal.format(rate), unit: rateMetricUnit };
}

/** "200 笔" / "0 笔" / "—"；表格单元格与单元测试共用同一份格式。 */
export function formatRatePer100Views(paidOrders: number, viewCount: number): string {
  const parts = ratePer100ViewsParts(paidOrders, viewCount);
  return parts ? `${parts.value} ${parts.unit}` : "—";
}

/**
 * 概览的展开说明，可从点击与键盘展开：
 * 统计范围、分子分母独立统计、可能大于 100、并非独立访客转化率。
 */
export const ratePer100ViewsExplain =
  "统计范围：所选时间范围内已支付订单数 ÷ 商品详情浏览次数 × 100，即每 100 次商品详情浏览对应的支付订单数。" +
  "分子与分母独立统计：订单也可能来自购物袋、收藏或直接下单，不一定经过商品详情页，因此数值可能大于 100。" +
  "它不是独立访客转化率，也不代表去重顾客的下单比例；没有详情浏览时显示「—」和「暂无详情浏览数据」，表示暂无可用比值。";
