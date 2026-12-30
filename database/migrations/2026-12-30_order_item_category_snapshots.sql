-- 历史品类贡献快照：按订单明细记录首次付款时的一级分类。
-- 可在已有数据库上重复执行：仅创建缺失表，并只为尚无快照的已付款订单明细补录；
-- 补录记录按迁移时的一级分类固定并明确标记为 MIGRATION_ESTIMATE（分类缺失为 MIGRATION_UNCATEGORIZED），
-- 不覆盖应用新版本写入的 PAYMENT 快照，也不改动订单、金额、库存或演示数据。
-- 产品访问层通常先用 `pnpm db:init` 创建表结构，再执行本迁移补录旧数据；
-- 或直接运行 `pnpm db:migrate:category-snapshots`（会执行本文件并输出补录统计）。
CREATE TABLE IF NOT EXISTS lm_order_item_category_snapshots (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_item_id BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NULL,
  category_name VARCHAR(80) NOT NULL,
  category_source ENUM('PAYMENT', 'MIGRATION_ESTIMATE', 'MIGRATION_UNCATEGORIZED') NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_order_item_category_snapshot (order_item_id),
  INDEX idx_order_item_category_snapshot_category (category_id),
  CONSTRAINT fk_order_item_category_snapshot_item FOREIGN KEY (order_item_id)
    REFERENCES lm_order_items(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO lm_order_item_category_snapshots
  (order_item_id, category_id, category_name, category_source)
SELECT i.id,
       COALESCE(parent.id, c.id),
       CASE WHEN c.id IS NULL OR COALESCE(parent.id, c.id) IS NULL THEN '未归类'
            ELSE COALESCE(parent.name, c.name) END,
       CASE WHEN c.id IS NULL OR COALESCE(parent.id, c.id) IS NULL THEN 'MIGRATION_UNCATEGORIZED'
            ELSE 'MIGRATION_ESTIMATE' END
FROM lm_order_items AS i
JOIN lm_orders AS o ON o.id = i.order_id
LEFT JOIN lm_products AS p ON p.id = i.product_id
LEFT JOIN lm_categories AS c ON c.id = p.category_id
LEFT JOIN lm_categories AS parent ON parent.id = c.parent_id
WHERE o.status IN ('PAID', 'SHIPPED', 'COMPLETED')
  AND o.paid_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM lm_order_item_category_snapshots AS s WHERE s.order_item_id = i.id
  );
