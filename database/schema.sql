CREATE TABLE IF NOT EXISTS lm_users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash CHAR(60) NOT NULL,
  nickname VARCHAR(80) NOT NULL,
  phone VARCHAR(24) NULL,
  role ENUM('CUSTOMER', 'STAFF', 'ADMIN') NOT NULL DEFAULT 'CUSTOMER',
  member_tier ENUM('BRONZE', 'SILVER', 'GOLD') NOT NULL DEFAULT 'BRONZE',
  total_spent_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_user_sessions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(512) NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES lm_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_addresses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  recipient_name VARCHAR(80) NOT NULL,
  phone VARCHAR(24) NOT NULL,
  province VARCHAR(60) NOT NULL,
  city VARCHAR(60) NOT NULL,
  district VARCHAR(60) NOT NULL,
  detail VARCHAR(255) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_addresses_user FOREIGN KEY (user_id) REFERENCES lm_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_categories (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  parent_id BIGINT UNSIGNED NULL,
  name VARCHAR(80) NOT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_categories_parent FOREIGN KEY (parent_id) REFERENCES lm_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_products (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  spu_code VARCHAR(40) NOT NULL UNIQUE,
  category_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(180) NOT NULL,
  subtitle VARCHAR(255) NULL,
  brand VARCHAR(80) NOT NULL,
  cover_url VARCHAR(255) NULL,
  gallery_json JSON NULL,
  description TEXT NOT NULL,
  attributes_json JSON NULL,
  status ENUM('DRAFT', 'ON_SALE', 'OFF_SHELF') NOT NULL DEFAULT 'DRAFT',
  sales_count INT UNSIGNED NOT NULL DEFAULT 0,
  view_count INT UNSIGNED NOT NULL DEFAULT 0,
  avg_rating DECIMAL(3, 2) NOT NULL DEFAULT 0,
  review_count INT UNSIGNED NOT NULL DEFAULT 0,
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_products_category_status (category_id, status),
  CONSTRAINT chk_products_rating CHECK (avg_rating BETWEEN 0 AND 5),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES lm_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_product_skus (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id BIGINT UNSIGNED NOT NULL,
  sku_code VARCHAR(40) NOT NULL UNIQUE,
  spec_json JSON NOT NULL,
  spec_summary VARCHAR(160) NOT NULL,
  price_cents INT UNSIGNED NOT NULL,
  original_price_cents INT UNSIGNED NULL,
  cost_cents INT UNSIGNED NOT NULL DEFAULT 0,
  stock INT NOT NULL DEFAULT 0,
  low_stock_threshold INT UNSIGNED NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_sku_product_active (product_id, is_active),
  CONSTRAINT chk_sku_stock_nonneg CHECK (stock >= 0),
  CONSTRAINT fk_sku_product FOREIGN KEY (product_id) REFERENCES lm_products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_cart_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  sku_id BIGINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  selected BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cart_user_sku (user_id, sku_id),
  CONSTRAINT chk_cart_quantity CHECK (quantity > 0),
  CONSTRAINT fk_cart_user FOREIGN KEY (user_id) REFERENCES lm_users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_sku FOREIGN KEY (sku_id) REFERENCES lm_product_skus(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_coupons (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  title VARCHAR(100) NOT NULL,
  discount_type ENUM('FIXED', 'PERCENT') NOT NULL,
  -- FIXED 以分计，PERCENT 为减免百分比，例如 5 表示 95 折。
  discount_value INT UNSIGNED NOT NULL,
  min_order_cents INT UNSIGNED NOT NULL DEFAULT 0,
  max_discount_cents INT UNSIGNED NULL,
  total_quota INT UNSIGNED NULL,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_coupons_amount CHECK (discount_value > 0 AND (discount_type = 'FIXED' OR discount_value <= 100)),
  CONSTRAINT chk_coupons_period CHECK (starts_at < ends_at),
  CONSTRAINT chk_coupons_quota CHECK (total_quota IS NULL OR used_count <= total_quota)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_orders (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_no VARCHAR(40) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  status ENUM('PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PENDING_PAYMENT',
  subtotal_cents BIGINT UNSIGNED NOT NULL,
  coupon_discount_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  member_discount_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  shipping_fee_cents INT UNSIGNED NOT NULL DEFAULT 0,
  payable_amount_cents BIGINT UNSIGNED NOT NULL,
  coupon_id BIGINT UNSIGNED NULL,
  coupon_code VARCHAR(40) NULL,
  address_snapshot_json JSON NOT NULL,
  buyer_remark VARCHAR(500) NULL,
  payment_method VARCHAR(40) NULL,
  payment_txn_no VARCHAR(80) NULL UNIQUE,
  shipping_carrier VARCHAR(80) NULL,
  tracking_no VARCHAR(100) NULL,
  expires_at DATETIME NOT NULL,
  cancel_reason VARCHAR(255) NULL,
  paid_at DATETIME NULL,
  shipped_at DATETIME NULL,
  completed_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_orders_user_created (user_id, created_at),
  INDEX idx_orders_status_expires (status, expires_at),
  INDEX idx_orders_paid_at (paid_at),
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES lm_users(id),
  CONSTRAINT fk_orders_coupon FOREIGN KEY (coupon_id) REFERENCES lm_coupons(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 第三轮整改升级：已初始化的数据库重复执行 schema.sql / pnpm db:init 时，仅通过 IF NOT EXISTS
-- 增量创建幂等下单表，不改动已有订单、购物袋与演示数据。历史订单没有提交标识记录，
-- 仍按原订单号正常读取；只有此后带 submissionKey 的下单会写入本表。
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

CREATE TABLE IF NOT EXISTS lm_order_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  sku_id BIGINT UNSIGNED NOT NULL,
  product_title VARCHAR(180) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  spec_summary VARCHAR(160) NOT NULL,
  image_url VARCHAR(255) NULL,
  unit_price_cents INT UNSIGNED NOT NULL,
  unit_cost_cents INT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  subtotal_cents BIGINT UNSIGNED NOT NULL,
  is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  INDEX idx_order_items_product (product_id),
  CONSTRAINT chk_order_items_quantity CHECK (quantity > 0),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES lm_orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 历史品类归属快照：按订单明细唯一记录首次付款时的一级分类（ID 仅作历史值，不设分类外键）。
-- 付款后的换类、改名、调整父子关系或移除商品都不会改写既有记录。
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

CREATE TABLE IF NOT EXISTS lm_order_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  from_status ENUM('PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED') NULL,
  to_status ENUM('PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED') NOT NULL,
  operator_id BIGINT UNSIGNED NULL,
  operator_role ENUM('CUSTOMER', 'STAFF', 'ADMIN', 'SYSTEM') NOT NULL,
  remark VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_order_events_timeline (order_id, created_at),
  CONSTRAINT fk_order_events_order FOREIGN KEY (order_id) REFERENCES lm_orders(id),
  CONSTRAINT fk_order_events_operator FOREIGN KEY (operator_id) REFERENCES lm_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_email_outbox (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  recipient_email VARCHAR(254) NOT NULL,
  email_type ENUM('PAYMENT_RECEIPT', 'SHIPMENT_CONFIRM', 'DELIVERY_CONFIRM') NOT NULL,
  subject VARCHAR(255) NOT NULL,
  html_body MEDIUMTEXT NOT NULL,
  delivery_mode ENUM('SMTP', 'MOCK') NOT NULL,
  status ENUM('SENT', 'MOCKED', 'FAILED') NOT NULL,
  error_message TEXT NULL,
  retry_count INT UNSIGNED NOT NULL DEFAULT 0,
  sent_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_outbox_order (order_id, created_at),
  CONSTRAINT fk_outbox_order FOREIGN KEY (order_id) REFERENCES lm_orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_browse_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  visitor_id VARCHAR(80) NULL,
  product_id BIGINT UNSIGNED NULL,
  action_type ENUM('LIST_VIEW', 'SEARCH', 'PRODUCT_DETAIL') NOT NULL,
  search_keyword VARCHAR(160) NULL,
  referrer VARCHAR(512) NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(512) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_browse_product_action (product_id, action_type, created_at),
  INDEX idx_browse_user_created (user_id, created_at),
  INDEX idx_browse_action_created (action_type, created_at),
  CONSTRAINT fk_browse_user FOREIGN KEY (user_id) REFERENCES lm_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_browse_product FOREIGN KEY (product_id) REFERENCES lm_products(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_purchase_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NULL,
  product_id BIGINT UNSIGNED NULL,
  sku_id BIGINT UNSIGNED NULL,
  action_type ENUM('CART_ADD', 'ORDER_CREATED', 'ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_COMPLETED', 'ORDER_CANCELLED', 'ORDER_EXPIRED') NOT NULL,
  amount_cents BIGINT UNSIGNED NULL,
  detail_json JSON NULL,
  ip_address VARCHAR(45) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_purchase_user_created (user_id, created_at),
  INDEX idx_purchase_action_created (action_type, created_at),
  CONSTRAINT fk_purchase_user FOREIGN KEY (user_id) REFERENCES lm_users(id),
  CONSTRAINT fk_purchase_order FOREIGN KEY (order_id) REFERENCES lm_orders(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_favorites (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fav_user_product (user_id, product_id),
  INDEX idx_fav_user_created (user_id, created_at),
  CONSTRAINT fk_fav_user FOREIGN KEY (user_id) REFERENCES lm_users(id) ON DELETE CASCADE,
  CONSTRAINT fk_fav_product FOREIGN KEY (product_id) REFERENCES lm_products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS lm_reviews (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  order_item_id BIGINT UNSIGNED NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  sku_spec_summary VARCHAR(160) NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  content TEXT NOT NULL,
  images_json JSON NULL,
  is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  admin_reply TEXT NULL,
  replied_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_review_product_vis (product_id, is_visible, created_at),
  CONSTRAINT chk_review_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_review_order FOREIGN KEY (order_id) REFERENCES lm_orders(id),
  CONSTRAINT fk_review_item FOREIGN KEY (order_item_id) REFERENCES lm_order_items(id),
  CONSTRAINT fk_review_user FOREIGN KEY (user_id) REFERENCES lm_users(id),
  CONSTRAINT fk_review_product FOREIGN KEY (product_id) REFERENCES lm_products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
