/**
 * 经营报表 CSV 的列定义与行构造。
 *
 * 报表同时包含「商品/汇总指标」与「品类贡献占比」两类数据：前八列保持原有布局，最后一列
 * 在商品与汇总行表示每百次详情浏览的支付订单数（笔），在分类行表示成交额占比（%）。
 * 末尾新增「分类来源」与「其中估算金额（分）」两列，用于明确迁移补录/缺少快照的口径；
 * 最后附一行口径说明。页面与 CSV 使用同一份分类快照数据。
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
  "分类来源",
  "其中估算金额（分）",
];

export type ReportCsvCell = string | number | null;

export interface ReportCsvCategory {
  categoryId?: number | null;
  name: string;
  gmvCents: number;
  sharePct: number;
  source?: string;
  sourceLabel?: string;
  estimatedGmvCents?: number;
}

export interface ReportCsvBasis {
  note: string;
  actualGmvCents: number;
  estimatedGmvCents: number;
  unclassifiedGmvCents: number;
  missingSnapshotGmvCents: number;
  estimatedItemCount: number;
  unclassifiedItemCount: number;
  missingSnapshotItemCount: number;
}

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
  categories: readonly ReportCsvCategory[];
  categoryBasis: ReportCsvBasis;
}

/** 详情浏览为 0 时导出空值；否则沿用服务端 conversionPct（已是两位小数）。 */
const rateCell = (viewCount: number, conversionPct: number): number | null =>
  viewCount > 0 ? conversionPct : null;

const fallbackSourceLabels: Record<string, string> = {
  PAYMENT: "付款时快照",
  MIGRATION_ESTIMATE: "迁移估算",
  MIGRATION_UNCATEGORIZED: "迁移未归类",
  MISSING: "缺少快照",
  MIXED: "混合来源",
};

export function reportCsvRows(report: ReportCsvReport): ReportCsvCell[][] {
  const basis = report.categoryBasis;
  const basisNote =
    `${basis.note} 付款时快照 ${basis.actualGmvCents} 分；` +
    `迁移估算 ${basis.estimatedGmvCents} 分（${basis.estimatedItemCount} 项）；` +
    `迁移未归类 ${basis.unclassifiedGmvCents} 分（${basis.unclassifiedItemCount} 项）；` +
    `缺少快照 ${basis.missingSnapshotGmvCents} 分（${basis.missingSnapshotItemCount} 项）。`;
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
      null,
      null,
    ],
    ...report.daily.map((item) => ["每日", item.date, item.gmvCents, item.paidOrders, null, null, null, null, null, null]),
    ...report.products.map((item) => [
      "商品",
      item.title,
      item.gmvCents,
      item.paidOrders,
      item.soldQty,
      item.grossProfitCents,
      item.viewCount,
      rateCell(item.viewCount, item.conversionPct),
      null,
      null,
    ]),
    ...report.categories.map((item) => [
      "分类",
      item.name,
      item.gmvCents,
      null,
      null,
      null,
      null,
      item.sharePct,
      item.sourceLabel ?? (item.source ? fallbackSourceLabels[item.source] ?? item.source : null),
      item.estimatedGmvCents ?? 0,
    ]),
    ["口径", basisNote, null, null, null, null, null, null, null, null],
  ];
}
