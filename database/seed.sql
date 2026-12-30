SET @demo_now = UTC_TIMESTAMP();

INSERT INTO lm_users (email, password_hash, nickname, role) VALUES
  (@demo_admin_email, @demo_admin_hash, '落木管理员', 'ADMIN'),
  (@demo_buyer_email, @demo_buyer_hash, '落木体验顾客', 'CUSTOMER'),
  ('history01@luomu.demo', @demo_historical_hash, '陈小满', 'CUSTOMER'),
  ('history02@luomu.demo', @demo_historical_hash, '林小暑', 'CUSTOMER'),
  ('history03@luomu.demo', @demo_historical_hash, '许白露', 'CUSTOMER'),
  ('history04@luomu.demo', @demo_historical_hash, '周冬至', 'CUSTOMER');

SELECT id INTO @demo_admin FROM lm_users WHERE email = @demo_admin_email;
SELECT id INTO @demo_buyer FROM lm_users WHERE email = @demo_buyer_email;

INSERT INTO lm_addresses (user_id, recipient_name, phone, province, city, district, detail, is_default)
SELECT id, nickname, '00000000000', '广东省', '广州市', '天河区', '演示路 1 号（虚构地址）', TRUE
FROM lm_users
WHERE email IN (@demo_buyer_email, 'history01@luomu.demo', 'history02@luomu.demo',
                'history03@luomu.demo', 'history04@luomu.demo');

INSERT INTO lm_categories (name, slug, sort_order) VALUES
  ('数码办公', 'tech-office', 10),
  ('家居器物', 'home-living', 20),
  ('随行穿搭', 'carry-wear', 30),
  ('厨房饮食', 'kitchen-table', 40),
  ('文具阅读', 'stationery-books', 50);

INSERT INTO lm_products (spu_code, category_id, title, subtitle, brand, cover_url, description, status)
SELECT CONCAT('LM-SPU-', catalog.code), category.id, catalog.title, catalog.description, '落木',
       CONCAT('/images/products/spu-', catalog.code, '.svg'), catalog.description, 'ON_SALE'
FROM (
  SELECT '01' AS code, 'tech-office' AS category_slug, '薄雾无线键盘' AS title, '轻薄布局，适合日常办公。' AS description
  UNION ALL SELECT '02', 'tech-office', '折线笔记本支架', '折叠收纳，可调整屏幕高度。'
  UNION ALL SELECT '03', 'tech-office', '留白桌面理线盒', '收纳桌面电源线和充电线。'
  UNION ALL SELECT '04', 'tech-office', '石墨随身充电器', '小体积，适合随身携带。'
  UNION ALL SELECT '05', 'home-living', '山影陶瓷花器', '哑光陶瓷，适合插放枝叶。'
  UNION ALL SELECT '06', 'home-living', '晨光调光台灯', '可调亮度，适合床边或书桌。'
  UNION ALL SELECT '07', 'home-living', '原木收纳托盘', '用于放置玄关和桌面的随身小物。'
  UNION ALL SELECT '08', 'carry-wear', '行迹帆布挎包', '可调肩带，内有随身物品隔层。'
  UNION ALL SELECT '09', 'carry-wear', '远途折叠晴雨伞', '折叠伞身，可收进通勤包。'
  UNION ALL SELECT '10', 'carry-wear', '山径轻量双肩包', '独立电脑夹层，适合日常通勤。'
  UNION ALL SELECT '11', 'kitchen-table', '白釉手冲咖啡杯', '白釉杯身，适合日常饮用。'
  UNION ALL SELECT '12', 'kitchen-table', '烟灰玻璃冷水壶', '透明壶身便于查看剩余水量。'
  UNION ALL SELECT '13', 'kitchen-table', '早茶陶瓷餐盘', '浅口盘型，可叠放收纳。'
  UNION ALL SELECT '14', 'stationery-books', '格页便携笔记本', '网格内页，用于记录和草图。'
  UNION ALL SELECT '15', 'stationery-books', '墨线中性笔组', '细针管笔尖，便于日常书写。'
  UNION ALL SELECT '16', 'stationery-books', '半页伸缩阅读架', '可调整阅读角度，折叠后收纳。'
) AS catalog
JOIN lm_categories AS category ON category.slug = catalog.category_slug
ORDER BY catalog.code;

INSERT INTO lm_product_skus
  (product_id, sku_code, spec_json, spec_summary, price_cents, original_price_cents, cost_cents, stock)
SELECT product.id, CONCAT(product.spu_code, '-', variant.code),
       JSON_OBJECT('颜色', variant.color), variant.color,
       pricing.price_cents + variant.extra_cents, pricing.price_cents + variant.extra_cents + 2000,
       FLOOR(pricing.price_cents * 0.6), variant.stock
FROM (
  SELECT 'LM-SPU-01' AS spu_code, 32900 AS price_cents
  UNION ALL SELECT 'LM-SPU-02', 15900
  UNION ALL SELECT 'LM-SPU-03', 5900
  UNION ALL SELECT 'LM-SPU-04', 20900
  UNION ALL SELECT 'LM-SPU-05', 18900
  UNION ALL SELECT 'LM-SPU-06', 28900
  UNION ALL SELECT 'LM-SPU-07', 9900
  UNION ALL SELECT 'LM-SPU-08', 17900
  UNION ALL SELECT 'LM-SPU-09', 12900
  UNION ALL SELECT 'LM-SPU-10', 35900
  UNION ALL SELECT 'LM-SPU-11', 8900
  UNION ALL SELECT 'LM-SPU-12', 14900
  UNION ALL SELECT 'LM-SPU-13', 7900
  UNION ALL SELECT 'LM-SPU-14', 4900
  UNION ALL SELECT 'LM-SPU-15', 3900
  UNION ALL SELECT 'LM-SPU-16', 11900
) AS pricing
JOIN lm_products AS product ON product.spu_code = pricing.spu_code
CROSS JOIN (
  SELECT 'A' AS code, '岩灰' AS color, 0 AS extra_cents, 36 AS stock
  UNION ALL SELECT 'B', '米白', 500, 22
  UNION ALL SELECT 'C', '墨黑', 800, 8
) AS variant
ORDER BY product.id, variant.code;

INSERT INTO lm_coupons (code, title, discount_type, discount_value, min_order_cents, total_quota, starts_at, ends_at)
VALUES
  ('WELCOME20', '满 199 元减 20 元', 'FIXED', 2000, 19900, 200, @demo_now - INTERVAL 14 DAY, @demo_now + INTERVAL 90 DAY),
  ('LUOMU95', '满 299 元打 95 折', 'PERCENT', 5, 29900, 300, @demo_now - INTERVAL 14 DAY, @demo_now + INTERVAL 90 DAY),
  ('SAVE50', '满 599 元减 50 元', 'FIXED', 5000, 59900, 100, @demo_now - INTERVAL 14 DAY, @demo_now + INTERVAL 90 DAY);

INSERT INTO lm_cart_items (user_id, sku_id, quantity, selected)
SELECT @demo_buyer, id, 1, sku_code = 'LM-SPU-02-B'
FROM lm_product_skus
WHERE sku_code IN ('LM-SPU-02-B', 'LM-SPU-14-B');

INSERT INTO lm_favorites (user_id, product_id)
SELECT @demo_buyer, id FROM lm_products WHERE spu_code IN ('LM-SPU-01', 'LM-SPU-06', 'LM-SPU-10');

INSERT INTO lm_orders
  (order_no, user_id, status, subtotal_cents, coupon_discount_cents, payable_amount_cents,
   coupon_id, coupon_code, address_snapshot_json, payment_method, payment_txn_no,
   shipping_carrier, tracking_no, expires_at, cancel_reason, paid_at, shipped_at, completed_at,
   cancelled_at, created_at, updated_at)
WITH RECURSIVE numbers AS (
  SELECT 1 AS n
  UNION ALL SELECT n + 1 FROM numbers WHERE n < 25
),
fixtures AS (
  SELECT n,
         ELT(MOD(FLOOR((n - 1) / 5) + n - 1, 5) + 1,
             'PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED') AS order_status,
         ELT(MOD(n - 1, 5) + 1, @demo_buyer_email, 'history01@luomu.demo',
             'history02@luomu.demo', 'history03@luomu.demo', 'history04@luomu.demo') AS buyer_email,
         CONCAT('LM-SPU-', LPAD(MOD(n - 1, 16) + 1, 2, '0'), '-A') AS sku_code,
         1 + MOD(n, 3) AS quantity
  FROM numbers
),
dated_fixtures AS (
  SELECT *,
         IF(order_status = 'PENDING_PAYMENT', @demo_now - INTERVAL n MINUTE,
            @demo_now - INTERVAL (2 + MOD(n * 3, 13)) DAY) AS placed_at
  FROM fixtures
)
SELECT CONCAT('LM-DEMO-', LPAD(fixture.n, 4, '0')), buyer.id, fixture.order_status,
       sku.price_cents * fixture.quantity, COALESCE(coupon.discount_value, 0),
       sku.price_cents * fixture.quantity - COALESCE(coupon.discount_value, 0), coupon.id, coupon.code,
       JSON_OBJECT('recipientName', address.recipient_name, 'phone', address.phone, 'province', address.province,
                   'city', address.city, 'district', address.district, 'detail', address.detail),
       IF(fixture.order_status IN ('PAID', 'SHIPPED', 'COMPLETED'), 'MOCK', NULL),
       IF(fixture.order_status IN ('PAID', 'SHIPPED', 'COMPLETED'), CONCAT('LM-TXN-DEMO-', fixture.n), NULL),
       IF(fixture.order_status IN ('SHIPPED', 'COMPLETED'), '演示物流', NULL),
       IF(fixture.order_status IN ('SHIPPED', 'COMPLETED'), CONCAT('LM-TRACK-DEMO-', fixture.n), NULL),
       fixture.placed_at + INTERVAL 30 MINUTE,
       IF(fixture.order_status = 'CANCELLED', IF(MOD(fixture.n, 2) = 0, '超时未付款', '顾客取消'), NULL),
       IF(fixture.order_status IN ('PAID', 'SHIPPED', 'COMPLETED'), fixture.placed_at + INTERVAL 10 MINUTE, NULL),
       IF(fixture.order_status IN ('SHIPPED', 'COMPLETED'), fixture.placed_at + INTERVAL 8 HOUR, NULL),
       IF(fixture.order_status = 'COMPLETED', fixture.placed_at + INTERVAL 1 DAY, NULL),
       IF(fixture.order_status = 'CANCELLED',
          fixture.placed_at + INTERVAL IF(MOD(fixture.n, 2) = 0, 31, 15) MINUTE, NULL),
       fixture.placed_at, fixture.placed_at
FROM dated_fixtures AS fixture
JOIN lm_users AS buyer ON buyer.email = fixture.buyer_email
JOIN lm_addresses AS address ON address.user_id = buyer.id AND address.is_default
JOIN lm_product_skus AS sku ON sku.sku_code = fixture.sku_code
LEFT JOIN lm_coupons AS coupon ON coupon.code = 'WELCOME20'
  AND MOD(fixture.n, 3) = 0 AND sku.price_cents * fixture.quantity >= coupon.min_order_cents
ORDER BY fixture.n;

INSERT INTO lm_order_items
  (order_id, product_id, sku_id, product_title, sku_code, spec_summary, image_url,
   unit_price_cents, unit_cost_cents, quantity, subtotal_cents)
SELECT orders.id, product.id, sku.id, product.title, sku.sku_code, sku.spec_summary, product.cover_url,
       sku.price_cents, sku.cost_cents, orders.subtotal_cents DIV sku.price_cents, orders.subtotal_cents
FROM lm_orders AS orders
JOIN lm_product_skus AS sku ON sku.sku_code = CONCAT(
  'LM-SPU-', LPAD(MOD(CAST(RIGHT(orders.order_no, 4) AS UNSIGNED) - 1, 16) + 1, 2, '0'), '-A'
)
JOIN lm_products AS product ON product.id = sku.product_id
WHERE orders.order_no REGEXP '^LM-DEMO-[0-9]{4}$';

-- 已付款演示订单的品类快照：与演示商品当前所属一级分类一致，来源为付款时快照。
INSERT INTO lm_order_item_category_snapshots
  (order_item_id, category_id, category_name, category_source)
SELECT i.id,
       COALESCE(parent.id, c.id),
       COALESCE(parent.name, c.name, '未归类'),
       'PAYMENT'
FROM lm_order_items AS i
JOIN lm_orders AS o ON o.id = i.order_id
LEFT JOIN lm_products AS p ON p.id = i.product_id
LEFT JOIN lm_categories AS c ON c.id = p.category_id
LEFT JOIN lm_categories AS parent ON parent.id = c.parent_id
WHERE o.order_no REGEXP '^LM-DEMO-[0-9]{4}$'
  AND o.status IN ('PAID', 'SHIPPED', 'COMPLETED')
  AND o.paid_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM lm_order_item_category_snapshots AS s WHERE s.order_item_id = i.id
  );

INSERT INTO lm_order_events (order_id, from_status, to_status, operator_id, operator_role, remark, created_at)
SELECT id, NULL, 'PENDING_PAYMENT', user_id, 'CUSTOMER', '提交订单', created_at
FROM lm_orders WHERE order_no LIKE 'LM-DEMO-%'
UNION ALL
SELECT id, 'PENDING_PAYMENT', 'PAID', user_id, 'CUSTOMER', '模拟付款', paid_at
FROM lm_orders WHERE order_no LIKE 'LM-DEMO-%' AND paid_at IS NOT NULL
UNION ALL
SELECT id, 'PAID', 'SHIPPED', @demo_admin, 'ADMIN', '录入演示运单', shipped_at
FROM lm_orders WHERE order_no LIKE 'LM-DEMO-%' AND shipped_at IS NOT NULL
UNION ALL
SELECT id, 'SHIPPED', 'COMPLETED', user_id, 'CUSTOMER', '确认收货', completed_at
FROM lm_orders WHERE order_no LIKE 'LM-DEMO-%' AND completed_at IS NOT NULL
UNION ALL
SELECT id, 'PENDING_PAYMENT', 'CANCELLED', IF(cancel_reason = '超时未付款', NULL, user_id),
       IF(cancel_reason = '超时未付款', 'SYSTEM', 'CUSTOMER'), cancel_reason, cancelled_at
FROM lm_orders WHERE order_no LIKE 'LM-DEMO-%' AND cancelled_at IS NOT NULL;

INSERT INTO lm_email_outbox (order_id, recipient_email, email_type, subject, html_body, delivery_mode, status, created_at)
SELECT orders.id, buyer.email, 'PAYMENT_RECEIPT', '落木订单付款成功',
       '<p>这是一封用于本地预览的付款回执。</p>', 'MOCK', 'MOCKED', orders.paid_at
FROM lm_orders AS orders JOIN lm_users AS buyer ON buyer.id = orders.user_id
WHERE orders.order_no LIKE 'LM-DEMO-%' AND orders.paid_at IS NOT NULL
UNION ALL
SELECT orders.id, buyer.email, 'SHIPMENT_CONFIRM', '落木订单已发货',
       '<p>这是一封用于本地预览的发货确认。</p>', 'MOCK', 'MOCKED', orders.shipped_at
FROM lm_orders AS orders JOIN lm_users AS buyer ON buyer.id = orders.user_id
WHERE orders.order_no LIKE 'LM-DEMO-%' AND orders.shipped_at IS NOT NULL
UNION ALL
SELECT orders.id, buyer.email, 'DELIVERY_CONFIRM', '落木订单已确认收货',
       '<p>这是一封用于本地预览的收货确认。</p>', 'MOCK', 'MOCKED', orders.completed_at
FROM lm_orders AS orders JOIN lm_users AS buyer ON buyer.id = orders.user_id
WHERE orders.order_no LIKE 'LM-DEMO-%' AND orders.completed_at IS NOT NULL;

INSERT INTO lm_browse_logs (user_id, visitor_id, product_id, action_type, search_keyword, created_at)
SELECT @demo_buyer, 'luomu-demo-visitor', id, 'PRODUCT_DETAIL', NULL,
       @demo_now - INTERVAL MOD(id, 7) DAY
FROM lm_products WHERE spu_code LIKE 'LM-SPU-%'
UNION ALL
SELECT @demo_buyer, 'luomu-demo-visitor', NULL, 'SEARCH', '键盘', @demo_now - INTERVAL 1 DAY
UNION ALL
SELECT NULL, 'luomu-demo-guest', NULL, 'SEARCH', '杯', @demo_now - INTERVAL 2 DAY
UNION ALL
SELECT NULL, 'luomu-demo-guest', NULL, 'LIST_VIEW', NULL, @demo_now - INTERVAL 2 DAY;

INSERT INTO lm_purchase_logs (user_id, order_id, product_id, sku_id, action_type, amount_cents, created_at)
SELECT orders.user_id, orders.id, items.product_id, items.sku_id,
       CASE events.to_status
         WHEN 'PENDING_PAYMENT' THEN 'ORDER_CREATED'
         WHEN 'PAID' THEN 'ORDER_PAID'
         WHEN 'SHIPPED' THEN 'ORDER_SHIPPED'
         WHEN 'COMPLETED' THEN 'ORDER_COMPLETED'
         ELSE IF(events.remark = '超时未付款', 'ORDER_EXPIRED', 'ORDER_CANCELLED')
       END,
       orders.payable_amount_cents, events.created_at
FROM lm_order_events AS events
JOIN lm_orders AS orders ON orders.id = events.order_id
JOIN lm_order_items AS items ON items.order_id = orders.id
WHERE orders.order_no LIKE 'LM-DEMO-%'
UNION ALL
SELECT cart.user_id, NULL, sku.product_id, cart.sku_id, 'CART_ADD', sku.price_cents * cart.quantity, @demo_now
FROM lm_cart_items AS cart JOIN lm_product_skus AS sku ON sku.id = cart.sku_id
WHERE cart.user_id = @demo_buyer;

INSERT INTO lm_reviews (order_id, order_item_id, user_id, product_id, sku_spec_summary, rating, content, created_at)
SELECT orders.id, items.id, orders.user_id, items.product_id, items.spec_summary,
       IF(MOD(items.id, 2) = 0, 4, 5), '包装完整，实物与商品描述一致。',
       orders.completed_at + INTERVAL 1 HOUR
FROM lm_orders AS orders JOIN lm_order_items AS items ON items.order_id = orders.id
WHERE orders.order_no LIKE 'LM-DEMO-%' AND orders.status = 'COMPLETED';

UPDATE lm_order_items AS items JOIN lm_reviews AS reviews ON reviews.order_item_id = items.id
SET items.is_reviewed = TRUE
WHERE reviews.content = '包装完整，实物与商品描述一致。';

UPDATE lm_products AS product
LEFT JOIN (
  SELECT product_id, COUNT(*) AS review_count, AVG(rating) AS avg_rating
  FROM lm_reviews WHERE is_visible GROUP BY product_id
) AS reviews ON reviews.product_id = product.id
LEFT JOIN (
  SELECT product_id, COUNT(*) AS view_count FROM lm_browse_logs
  WHERE action_type = 'PRODUCT_DETAIL' GROUP BY product_id
) AS views ON views.product_id = product.id
LEFT JOIN (
  SELECT items.product_id, SUM(items.quantity) AS sales_count
  FROM lm_order_items AS items JOIN lm_orders AS orders ON orders.id = items.order_id
  WHERE orders.status IN ('PAID', 'SHIPPED', 'COMPLETED') GROUP BY items.product_id
) AS sales ON sales.product_id = product.id
SET product.review_count = COALESCE(reviews.review_count, 0),
    product.avg_rating = COALESCE(reviews.avg_rating, 0),
    product.view_count = COALESCE(views.view_count, 0),
    product.sales_count = COALESCE(sales.sales_count, 0)
WHERE product.spu_code LIKE 'LM-SPU-%';

UPDATE lm_product_skus AS sku
JOIN (
  SELECT items.sku_id, SUM(items.quantity) AS reserved_quantity
  FROM lm_order_items AS items JOIN lm_orders AS orders ON orders.id = items.order_id
  WHERE orders.order_no LIKE 'LM-DEMO-%' AND orders.status <> 'CANCELLED'
  GROUP BY items.sku_id
) AS reservations ON reservations.sku_id = sku.id
SET sku.stock = sku.stock - reservations.reserved_quantity;

UPDATE lm_coupons AS coupon
JOIN (
  SELECT coupon_id, COUNT(*) AS used_count FROM lm_orders
  WHERE order_no LIKE 'LM-DEMO-%' AND status <> 'CANCELLED' GROUP BY coupon_id
) AS redemptions ON redemptions.coupon_id = coupon.id
SET coupon.used_count = redemptions.used_count;

UPDATE lm_users AS buyer
JOIN (
  SELECT user_id, SUM(payable_amount_cents) AS total_spent_cents FROM lm_orders
  WHERE order_no LIKE 'LM-DEMO-%' AND status = 'COMPLETED' GROUP BY user_id
) AS totals ON totals.user_id = buyer.id
SET buyer.total_spent_cents = totals.total_spent_cents,
    buyer.member_tier = CASE
      WHEN totals.total_spent_cents >= 200000 THEN 'GOLD'
      WHEN totals.total_spent_cents >= 50000 THEN 'SILVER'
      ELSE 'BRONZE'
    END;
