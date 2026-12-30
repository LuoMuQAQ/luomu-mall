import { z } from "zod";
import { pool, rows, withTransaction } from "../config/db.ts";

const day = 86_400_000;
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const shopDay = (time: number) => isoDay(time + 8 * 3_600_000);
const dayFields = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
export const dateQuery = dayFields.refine(({ from, to }) => !from || !to || from <= to);

export function dateBounds(query: z.output<typeof dayFields>) {
  return {
    lower: query.from ? new Date(query.from + "T00:00:00+08:00") : undefined,
    upper: query.to ? new Date(Date.parse(query.to + "T00:00:00+08:00") + day) : undefined,
  };
}

const reportRange = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }).transform((query) => {
  const to = query.to ?? shopDay(Date.now());
  const from = query.from ?? isoDay(Date.parse(to) - 29 * day);
  return { from, to };
}).refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) < 366 * day);
export { reportRange };

type Range = z.output<typeof reportRange>;
type Overview = { gmvCents: string; paidOrders: number; productViews: number; newCustomers: number };
type Daily = { date: string; gmvCents: number; paidOrders: number };
type Sales = { gmvCents: string; grossProfitCents: string; soldQty: string; viewCount: number; paidOrders: number };
const paid = "status IN ('PAID', 'SHIPPED', 'COMPLETED') AND paid_at >= ? AND paid_at < ?";
const dateColumn = "DATE_FORMAT(DATE_ADD(paid_at, INTERVAL 8 HOUR), '%Y-%m-%d')";

// Distribute each order's real payment across its lines. The differences of cumulative
// shares keep rounding remainders in the order total, including multi-SKU orders.
const allocation = `WITH amounts AS (
  SELECT i.id, i.order_id, i.product_id, i.product_title, i.quantity, i.unit_cost_cents, i.subtotal_cents,
    o.payable_amount_cents,
    SUM(i.subtotal_cents) OVER (PARTITION BY i.order_id) AS line_total,
    SUM(i.subtotal_cents) OVER (PARTITION BY i.order_id ORDER BY i.id ROWS UNBOUNDED PRECEDING) AS cumulative,
    ROW_NUMBER() OVER (PARTITION BY i.order_id ORDER BY i.id) AS line_number
  FROM lm_order_items i JOIN lm_orders o ON o.id = i.order_id WHERE ${paid}
), allocated AS (
  SELECT *, CASE WHEN line_total = 0 THEN IF(line_number = 1, payable_amount_cents, 0)
    ELSE FLOOR(payable_amount_cents * cumulative / line_total) -
      FLOOR(payable_amount_cents * (cumulative - subtotal_cents) / line_total) END AS revenue
  FROM amounts
)`;

export async function getReport(range: Range) {
  const { lower, upper } = dateBounds(range);
  const dates = [lower!, upper!];
  const snapshot = await withTransaction(async (db) => {
    const [summary] = await rows<Overview>(db, `SELECT
      (SELECT COALESCE(SUM(payable_amount_cents), 0) FROM lm_orders WHERE ${paid}) AS gmvCents,
      (SELECT COUNT(*) FROM lm_orders WHERE ${paid}) AS paidOrders,
      (SELECT COUNT(*) FROM lm_browse_logs WHERE action_type = 'PRODUCT_DETAIL' AND created_at >= ? AND created_at < ?) AS productViews,
      (SELECT COUNT(*) FROM lm_users WHERE role = 'CUSTOMER' AND created_at >= ? AND created_at < ?) AS newCustomers`,
    [...dates, ...dates, ...dates, ...dates]);
    const trend = await rows<{ date: string; gmvCents: string; paidOrders: number }>(db,
      `SELECT ${dateColumn} AS date, SUM(payable_amount_cents) AS gmvCents, COUNT(*) AS paidOrders
      FROM lm_orders WHERE ${paid} GROUP BY ${dateColumn} ORDER BY date`, dates);
    const products = await rows<Sales & { productId: number; title: string; spuCode: string | null; coverUrl: string | null; activeRecord: number }>(db,
      `${allocation}, sales AS (
        SELECT product_id, MAX(product_title) AS title, SUM(revenue) AS gmvCents, SUM(quantity) AS soldQty,
          COUNT(DISTINCT order_id) AS paidOrders, SUM(revenue - CAST(unit_cost_cents AS DECIMAL(20,0)) * quantity) AS grossProfitCents
        FROM allocated GROUP BY product_id
      ), views AS (
        SELECT product_id, COUNT(*) AS viewCount FROM lm_browse_logs WHERE action_type = 'PRODUCT_DETAIL'
        AND created_at >= ? AND created_at < ? GROUP BY product_id
      )
      SELECT sales.product_id AS productId, COALESCE(p.title, sales.title) AS title, p.spu_code AS spuCode,
        p.cover_url AS coverUrl, (p.id IS NOT NULL AND p.deleted_at IS NULL) AS activeRecord,
        sales.gmvCents, sales.grossProfitCents, sales.soldQty, sales.paidOrders, COALESCE(views.viewCount, 0) AS viewCount
      FROM sales LEFT JOIN lm_products p ON p.id = sales.product_id LEFT JOIN views ON views.product_id = sales.product_id
      ORDER BY sales.gmvCents DESC, sales.soldQty DESC, sales.product_id LIMIT 10`, [...dates, ...dates]);
    const categories = await rows<{
      categoryId: number | null; name: string; gmvCents: string; actualGmvCents: string;
      estimatedGmvCents: string; unclassifiedGmvCents: string; missingSnapshotGmvCents: string;
      estimatedItemCount: number; unclassifiedItemCount: number; missingSnapshotItemCount: number;
    }>(db,
      `${allocation}, classified AS (
        SELECT a.*, s.category_id AS snapshotCategoryId, s.category_name AS snapshotCategoryName,
          s.category_source AS snapshotSource
        FROM allocated a LEFT JOIN lm_order_item_category_snapshots s ON s.order_item_id = a.id
      ), named AS (
        SELECT snapshotCategoryId, snapshotSource, revenue,
          CASE WHEN snapshotSource IS NULL THEN '缺少分类快照'
               WHEN snapshotSource = 'MIGRATION_UNCATEGORIZED' THEN '未归类'
               ELSE COALESCE(snapshotCategoryName, '未归类') END AS categoryName
        FROM classified
      ) SELECT snapshotCategoryId AS categoryId, categoryName AS name,
        SUM(revenue) AS gmvCents,
        SUM(CASE WHEN snapshotSource = 'PAYMENT' THEN revenue ELSE 0 END) AS actualGmvCents,
        SUM(CASE WHEN snapshotSource = 'MIGRATION_ESTIMATE' THEN revenue ELSE 0 END) AS estimatedGmvCents,
        SUM(CASE WHEN snapshotSource = 'MIGRATION_UNCATEGORIZED' THEN revenue ELSE 0 END) AS unclassifiedGmvCents,
        SUM(CASE WHEN snapshotSource IS NULL THEN revenue ELSE 0 END) AS missingSnapshotGmvCents,
        COUNT(CASE WHEN snapshotSource = 'MIGRATION_ESTIMATE' THEN 1 END) AS estimatedItemCount,
        COUNT(CASE WHEN snapshotSource = 'MIGRATION_UNCATEGORIZED' THEN 1 END) AS unclassifiedItemCount,
        COUNT(CASE WHEN snapshotSource IS NULL THEN 1 END) AS missingSnapshotItemCount
      FROM named GROUP BY snapshotCategoryId, categoryName
      ORDER BY gmvCents DESC, snapshotCategoryId IS NULL, snapshotCategoryId, categoryName`, dates);
    const stockFrom = `FROM lm_product_skus s JOIN lm_products p ON p.id = s.product_id
      JOIN lm_categories c ON c.id = p.category_id LEFT JOIN lm_categories parent ON parent.id = c.parent_id
      WHERE s.is_active AND s.stock <= s.low_stock_threshold AND p.status = 'ON_SALE' AND p.deleted_at IS NULL
        AND c.is_active AND (parent.id IS NULL OR parent.is_active)`;
    const [lowStockCount] = await rows<{ total: number }>(db, `SELECT COUNT(*) AS total ${stockFrom}`);
    const lowStock = await rows(db, `SELECT s.id, s.sku_code AS skuCode, s.spec_summary AS specSummary, s.stock,
      s.low_stock_threshold AS threshold, p.id AS productId, p.title, p.cover_url AS coverUrl
      ${stockFrom} ORDER BY s.stock, s.id LIMIT 8`);
    return { summary, trend, products, categories, lowStock, lowStockCount: Number(lowStockCount.total) };
  });
  const trend = new Map(snapshot.trend.map(({ date, gmvCents, paidOrders }) => [date, { date, gmvCents: Number(gmvCents), paidOrders }]));
  const daily: Daily[] = [];
  for (let time = Date.parse(range.from); time <= Date.parse(range.to); time += day) {
    const date = isoDay(time);
    daily.push(trend.get(date) ?? { date, gmvCents: 0, paidOrders: 0 });
  }
  const gmvCents = Number(snapshot.summary.gmvCents);
  const { paidOrders, productViews, newCustomers } = snapshot.summary;
  const percent = (numerator: number, denominator: number) => denominator ? Math.round(numerator / denominator * 10000) / 100 : 0;
  const sourceLabels: Record<string, string> = {
    PAYMENT: "付款时快照",
    MIGRATION_ESTIMATE: "迁移估算",
    MIGRATION_UNCATEGORIZED: "迁移未归类",
    MISSING: "缺少快照",
    MIXED: "混合来源",
  };
  const categories = snapshot.categories.map((item) => {
    const gmv = Number(item.gmvCents);
    const actualGmvCents = Number(item.actualGmvCents);
    const estimatedGmvCents = Number(item.estimatedGmvCents);
    const unclassifiedGmvCents = Number(item.unclassifiedGmvCents);
    const missingSnapshotGmvCents = Number(item.missingSnapshotGmvCents);
    const sources = [
      actualGmvCents > 0 ? "PAYMENT" : "",
      estimatedGmvCents > 0 ? "MIGRATION_ESTIMATE" : "",
      unclassifiedGmvCents > 0 ? "MIGRATION_UNCATEGORIZED" : "",
      missingSnapshotGmvCents > 0 ? "MISSING" : "",
    ].filter(Boolean);
    const source = sources.length > 1 ? "MIXED" : sources[0] ?? "PAYMENT";
    return {
      categoryId: item.categoryId === null ? null : Number(item.categoryId),
      name: item.name,
      gmvCents: gmv,
      sharePct: percent(gmv, gmvCents),
      actualGmvCents,
      estimatedGmvCents,
      unclassifiedGmvCents,
      missingSnapshotGmvCents,
      estimatedItemCount: Number(item.estimatedItemCount),
      unclassifiedItemCount: Number(item.unclassifiedItemCount),
      missingSnapshotItemCount: Number(item.missingSnapshotItemCount),
      source,
      sourceLabel: sourceLabels[source],
    };
  });
  const sumBy = (pick: (item: (typeof categories)[number]) => number) =>
    categories.reduce((sum, item) => sum + pick(item), 0);
  const categoryBasis = {
    method: "PAID_TIME_SNAPSHOT",
    label: "按付款时一级分类快照",
    note: "品类归属按订单首次付款时的商品一级分类快照固定；迁移补录的旧订单按迁移时分类估算，不代表付款时真实分类；缺少快照的金额仍计入总额并单独标识。",
    actualGmvCents: sumBy((item) => item.actualGmvCents),
    estimatedGmvCents: sumBy((item) => item.estimatedGmvCents),
    unclassifiedGmvCents: sumBy((item) => item.unclassifiedGmvCents),
    missingSnapshotGmvCents: sumBy((item) => item.missingSnapshotGmvCents),
    estimatedItemCount: sumBy((item) => item.estimatedItemCount),
    unclassifiedItemCount: sumBy((item) => item.unclassifiedItemCount),
    missingSnapshotItemCount: sumBy((item) => item.missingSnapshotItemCount),
  };
  return {
    range,
    overview: { gmvCents, paidOrders, averageOrderCents: paidOrders ? Math.round(gmvCents / paidOrders) : 0,
      productViews, newCustomers, conversionPct: percent(paidOrders, productViews) },
    daily,
    products: snapshot.products.map((item) => ({ ...item, soldQty: Number(item.soldQty), gmvCents: Number(item.gmvCents),
      grossProfitCents: Number(item.grossProfitCents), conversionPct: percent(item.paidOrders, item.viewCount) })),
    categories,
    categoryBasis,
    lowStock: snapshot.lowStock,
    lowStockCount: snapshot.lowStockCount,
  };
}

export async function listOrderExport(where: string, params: (number | string | Date | null)[]) {
  return rows<{ orderNo: string; status: string; buyer: string; email: string; payableCents: number;
    carrier: string | null; trackingNo: string | null; createdAt: Date; paidAt: Date | null }>(pool,
    `SELECT o.order_no AS orderNo, o.status, u.nickname AS buyer, u.email, o.payable_amount_cents AS payableCents,
    o.shipping_carrier AS carrier, o.tracking_no AS trackingNo, o.created_at AS createdAt, o.paid_at AS paidAt
    FROM lm_orders o JOIN lm_users u ON u.id = o.user_id WHERE ${where} ORDER BY o.created_at DESC, o.id DESC`, params);
}
