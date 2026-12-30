import type { PoolConnection } from "mysql2/promise";
import { rows, write } from "../config/db.ts";

/**
 * 在订单首次付款成功的同一事务内，为各订单明细写入一级分类快照。
 *
 * 先锁订单明细对应的商品行，再按 ID 顺序锁全部一级/子分类（共享锁），
 * 与后台改商品分类/改分类关系的写事务串行化，保证读到的是同一提交时点的分类。
 * 快照只插入一次：ON DUPLICATE KEY UPDATE 不回写既有分类名称、ID 或来源。
 */
export async function snapshotOrderCategories(db: PoolConnection, orderId: number) {
  const items = await rows<{ id: number; productId: number }>(db,
    "SELECT id, product_id AS productId FROM lm_order_items WHERE order_id = ? ORDER BY id", [orderId]);
  if (!items.length) return;

  const productIds = [...new Set(items.map((item) => Number(item.productId)))].sort((left, right) => left - right);
  const placeholders = productIds.map(() => "?").join(", ");
  const products = await rows<{ id: number; categoryId: number | null }>(db,
    `SELECT id, category_id AS categoryId FROM lm_products WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,
    productIds);
  const categories = await rows<{ id: number; parentId: number | null; name: string }>(db,
    "SELECT id, parent_id AS parentId, name FROM lm_categories ORDER BY id FOR SHARE");
  const productMap = new Map(products.map((product) => [Number(product.id), product]));
  const categoryMap = new Map(categories.map((category) => [Number(category.id), category]));

  for (const item of items) {
    const product = productMap.get(Number(item.productId));
    const category = product?.categoryId === null || product?.categoryId === undefined
      ? undefined
      : categoryMap.get(Number(product.categoryId));
    const parent = category?.parentId === null || category?.parentId === undefined
      ? undefined
      : categoryMap.get(Number(category.parentId));
    const primary = parent ?? category;
    await write(db, `INSERT INTO lm_order_item_category_snapshots
      (order_item_id, category_id, category_name, category_source)
      VALUES (?, ?, ?, 'PAYMENT')
      ON DUPLICATE KEY UPDATE order_item_id = order_item_id`,
    [item.id, primary ? Number(primary.id) : null, primary?.name ?? "未归类"]);
  }
}
