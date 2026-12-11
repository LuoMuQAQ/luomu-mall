-- 第三轮整改：立即购买/购物袋结算的持久化提交标识。
-- 可在已有数据库上重复执行；只新增表，不改动历史订单、演示数据、库存或购物袋。
-- 常规升级仍推荐直接执行 `pnpm db:init`（schema.sql 全部使用 IF NOT EXISTS）。
CREATE TABLE IF NOT EXISTS lm_order_submissions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  submission_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  order_no VARCHAR(40) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_order_submissions_user_key (user_id, submission_key),
  UNIQUE KEY uq_order_submissions_order (order_id),
  CONSTRAINT fk_order_submissions_user FOREIGN KEY (user_id) REFERENCES lm_users(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_submissions_order FOREIGN KEY (order_id) REFERENCES lm_orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
