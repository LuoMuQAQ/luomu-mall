/**
 * 经营报表 CSV 的列定义与行构造。
 *
 * 报表同时包含「商品/汇总指标」与「品类贡献占比」两类数据：最后一列在商品与汇总行
 * 表示每百次详情浏览的支付订单数（笔），在分类行表示成交额占比（%）。列数与顺序
 * 保持不变，只把两类单位在表头写清楚，避免同一列被读成同一种口径。
 *
 * 没有分母（详情浏览为 0）时该列导出空值而不是 0：空值表示「无可用比值」，
 * 0 会被读成「转化很差」。分类行的占比始终是有效百分比，照常导出。
 */

export const reportCsvHeader: string[] = [
  "类型",
  "名称或日期",
  "实付金额（分）",
  "已支付订单",
  "销量",
  "估算毛利（分）",
  "详情浏览次数",
  "每百次浏览支付订单（笔）/ 品类贡献（%）",
];

export type ReportCsvCell = string | number | null;

export interface ReportCsvReport {
  range: { from: string; to: string };
  overview: {
    gmvCents: number;
    paidOrders: number;
    productViews: number;
    conversionPct: number;
  };
  daily: readonly { date: string; gmvCents: number; paidOrders: number }[];
  products: readonly {
    title: string;
    gmvCents: number;
    paidOrders: number;
    soldQty: number;
    grossProfitCents: number;
    viewCount: number;
    conversionPct: number;
  }[];
  categories: readonly { name: string; gmvCents: number; sharePct: number }[];
}

/** 详情浏览为 0 时导出空值；否则沿用服务端 conversionPct（已是两位小数）。 */
const rateCell = (viewCount: number, conversionPct: number): number | null =>
  viewCount > 0 ? conversionPct : null;

export function reportCsvRows(report: ReportCsvReport): ReportCsvCell[][] {
  return [
    [
      "汇总",
      `${report.range.from} 至 ${report.range.to}`,
      report.overview.gmvCents,
      report.overview.paidOrders,
      null,
      null,
      report.overview.productViews,
      rateCell(report.overview.productViews, report.overview.conversionPct),
    ],
    ...report.daily.map((item) => ["每日", item.date, item.gmvCents, item.paidOrders, null, null, null, null]),
    ...report.products.map((item) => [
      "商品",
      item.title,
      item.gmvCents,
      item.paidOrders,
      item.soldQty,
      item.grossProfitCents,
      item.viewCount,
      rateCell(item.viewCount, item.conversionPct),
    ]),
    ...report.categories.map((item) => ["分类", item.name, item.gmvCents, null, null, null, null, item.sharePct]),
  ];
}
