import { Router } from "express";
import { pool, rows, write } from "../config/db.ts";
import { requireAuth, requireUser } from "../middlewares/auth.ts";
import { AppError, idParam, parse } from "../middlewares/http.ts";

export const favoritesRouter = Router();
favoritesRouter.use(requireAuth);

favoritesRouter.get("/", async (request, response) => {
  response.json(await rows(pool, `SELECT p.id AS productId, p.title, p.cover_url AS coverUrl, f.created_at AS createdAt,
    (p.status = 'ON_SALE' AND p.deleted_at IS NULL AND c.is_active AND (parent.id IS NULL OR parent.is_active)) AS available,
    (SELECT COALESCE(MIN(CASE WHEN s.stock > 0 THEN s.price_cents END), MIN(s.price_cents))
     FROM lm_product_skus s WHERE s.product_id = p.id AND s.is_active) AS minPriceCents
    FROM lm_favorites f JOIN lm_products p ON p.id = f.product_id JOIN lm_categories c ON c.id = p.category_id
    LEFT JOIN lm_categories parent ON parent.id = c.parent_id
    WHERE f.user_id = ? ORDER BY f.created_at DESC, f.id DESC`, [requireUser(request).id]));
});

favoritesRouter.post("/:productId", async (request, response) => {
  const productId = parse(idParam, request.params.productId);
  const result = await write(pool, `INSERT INTO lm_favorites (user_id, product_id)
    SELECT ?, p.id FROM lm_products p JOIN lm_categories c ON c.id = p.category_id
    LEFT JOIN lm_categories parent ON parent.id = c.parent_id WHERE p.id = ? AND p.status = 'ON_SALE'
    AND p.deleted_at IS NULL AND c.is_active AND (parent.id IS NULL OR parent.is_active)
    ON DUPLICATE KEY UPDATE lm_favorites.id = lm_favorites.id`, [requireUser(request).id, productId]);
  if (!result.affectedRows) {
    const [existing] = await rows<{ id: number }>(pool,
      "SELECT id FROM lm_favorites WHERE user_id = ? AND product_id = ?", [requireUser(request).id, productId]);
    if (!existing) throw new AppError(404, "PRODUCT_NOT_FOUND", "商品不存在或已下架。");
  }
  response.sendStatus(204);
});

favoritesRouter.delete("/:productId", async (request, response) => {
  const productId = parse(idParam, request.params.productId);
  await write(pool, "DELETE FROM lm_favorites WHERE user_id = ? AND product_id = ?", [requireUser(request).id, productId]);
  response.sendStatus(204);
});
