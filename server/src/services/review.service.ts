import type { PoolConnection } from "mysql2/promise";
import { hasMysqlCode, pool, rows, withTransaction, write } from "../config/db.ts";
import { AppError, pageResult } from "../middlewares/http.ts";

const reviewFields = `r.id, r.product_id AS productId, r.rating, r.content, r.sku_spec_summary AS specSummary,
  COALESCE(r.images_json, JSON_ARRAY()) AS images, r.admin_reply AS adminReply, r.replied_at AS repliedAt, r.created_at AS createdAt`;

async function refreshRating(db: PoolConnection, productId: number) {
  await write(db, `UPDATE lm_products p JOIN (
      SELECT COUNT(*) AS reviewCount, COALESCE(AVG(rating), 0) AS avgRating
      FROM lm_reviews WHERE product_id = ? AND is_visible
    ) stats SET p.review_count = stats.reviewCount, p.avg_rating = stats.avgRating WHERE p.id = ?`, [productId, productId]);
}

export async function publicReviews(productId: number, page: number, pageSize: number) {
  return withTransaction(async (db) => {
    const [product] = await rows<{ id: number }>(db, `SELECT p.id FROM lm_products p JOIN lm_categories c ON c.id = p.category_id
      LEFT JOIN lm_categories parent ON parent.id = c.parent_id WHERE p.id = ? AND p.status = 'ON_SALE'
      AND p.deleted_at IS NULL AND c.is_active AND (parent.id IS NULL OR parent.is_active)`, [productId]);
    if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "商品不存在或已下架。");

    const spread = await rows<{ rating: number; total: number }>(db, `SELECT rating, COUNT(*) AS total
      FROM lm_reviews WHERE product_id = ? AND is_visible GROUP BY rating`, [productId]);
    const total = spread.reduce((count, row) => count + row.total, 0);
    const items = await rows(db, `SELECT ${reviewFields}, IF(r.is_anonymous, '匿名顾客', u.nickname) AS nickname
      FROM lm_reviews r JOIN lm_users u ON u.id = r.user_id WHERE r.product_id = ? AND r.is_visible
      ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`, [productId, pageSize, (page - 1) * pageSize]);
    return {
      ...pageResult(items, total, page, pageSize),
      distribution: [1, 2, 3, 4, 5].map((rating) => ({ rating, count: spread.find((row) => row.rating === rating)?.total ?? 0 })),
    };
  });
}

export async function submitReview(userId: number, orderNo: string, itemId: number, body: {
  rating: number;
  content: string;
  isAnonymous: boolean;
  images: string[];
}) {
  try {
    return await withTransaction(async (db) => {
      const [item] = await rows<{ orderId: number; status: string; productId: number; specSummary: string; isReviewed: number }>(db,
        `SELECT o.id AS orderId, o.status, i.product_id AS productId, i.spec_summary AS specSummary, i.is_reviewed AS isReviewed
         FROM lm_orders o JOIN lm_order_items i ON i.order_id = o.id
         WHERE o.order_no = ? AND o.user_id = ? AND i.id = ? FOR UPDATE`, [orderNo, userId, itemId]);
      if (!item) throw new AppError(404, "ORDER_ITEM_NOT_FOUND", "订单商品不存在。");
      if (item.status !== "COMPLETED") throw new AppError(400, "ORDER_NOT_COMPLETED", "确认收货后才可评价。");
      if (item.isReviewed) throw new AppError(409, "ALREADY_REVIEWED", "该订单商品已评价。");
      const [product] = await rows<{ id: number }>(db, "SELECT id FROM lm_products WHERE id = ? FOR UPDATE", [item.productId]);
      if (!product) throw new AppError(409, "PRODUCT_NOT_FOUND", "该商品已移除，无法评价。");
      const saved = await write(db, `INSERT INTO lm_reviews
        (order_id, order_item_id, user_id, product_id, sku_spec_summary, rating, content, is_anonymous, images_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [item.orderId, itemId, userId, item.productId, item.specSummary, body.rating, body.content, body.isAnonymous,
        JSON.stringify(body.images)]);
      await write(db, "UPDATE lm_order_items SET is_reviewed = TRUE WHERE id = ?", [itemId]);
      await refreshRating(db, item.productId);
      return { id: saved.insertId, productId: item.productId, orderItemId: itemId, ...body };
    });
  } catch (error) {
    if (hasMysqlCode(error, "ER_DUP_ENTRY")) throw new AppError(409, "ALREADY_REVIEWED", "该订单商品已评价。");
    throw error;
  }
}

export async function listReviews(page: number, pageSize: number, userId?: number) {
  const where = userId === undefined ? "" : "WHERE r.user_id = ?";
  const params = userId === undefined ? [] : [userId];
  const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total FROM lm_reviews r ${where}`, params);
  const items = await rows(pool, `SELECT ${reviewFields}, r.is_anonymous AS isAnonymous, r.is_visible AS isVisible,
    r.order_item_id AS orderItemId, i.product_title AS title, o.order_no AS orderNo
    FROM lm_reviews r JOIN lm_order_items i ON i.id = r.order_item_id JOIN lm_orders o ON o.id = r.order_id
    ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  return pageResult(items, count.total, page, pageSize);
}

export async function moderateReview(id: number, changes: { isVisible?: boolean; reply?: string | null }) {
  return withTransaction(async (db) => {
    const [review] = await rows<{ productId: number }>(db, "SELECT product_id AS productId FROM lm_reviews WHERE id = ?",
      [id]);
    if (!review) throw new AppError(404, "REVIEW_NOT_FOUND", "评价不存在。");
    await rows(db, "SELECT id FROM lm_products WHERE id = ? FOR UPDATE", [review.productId]);
    await write(db, `UPDATE lm_reviews SET is_visible = COALESCE(?, is_visible),
      admin_reply = IF(?, ?, admin_reply), replied_at = IF(?, IF(? IS NULL, NULL, NOW()), replied_at) WHERE id = ?`,
    [changes.isVisible ?? null, changes.reply !== undefined, changes.reply ?? null,
      changes.reply !== undefined, changes.reply ?? null, id]);
    if (changes.isVisible !== undefined) await refreshRating(db, review.productId);
    const [updated] = await rows(db, `SELECT ${reviewFields}, r.is_visible AS isVisible FROM lm_reviews r WHERE r.id = ?`, [id]);
    return updated;
  });
}
