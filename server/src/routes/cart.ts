import { Router } from "express";
import { z } from "zod";
import type { PoolConnection } from "mysql2/promise";
import { pool, rows, withTransaction, write } from "../config/db.ts";
import { requireAuth, requireUser } from "../middlewares/auth.ts";
import { AppError, idParam, parse, positiveId } from "../middlewares/http.ts";
import { lockBuyer } from "../services/commerce.ts";

const quantity = z.int().min(1).max(999);
const addBody = z.object({ skuId: positiveId, quantity, selected: z.boolean().optional() });
const editBody = z.object({ quantity: quantity.optional(), selected: z.boolean().optional() })
  .refine((body) => body.quantity !== undefined || body.selected !== undefined);
const dbItemFields = "id, sku_id AS skuId, quantity, selected";
interface CartItem {
  id: number;
  skuId: number;
  quantity: number;
  selected: number;
}

async function checkStock(db: PoolConnection, skuId: number, count: number) {
  const [sku] = await rows<{ productId: number; stock: number; priceCents: number }>(db,
    `SELECT s.product_id AS productId, s.stock, s.price_cents AS priceCents FROM lm_product_skus s
     JOIN lm_products p ON p.id = s.product_id JOIN lm_categories c ON c.id = p.category_id
     LEFT JOIN lm_categories parent ON parent.id = c.parent_id
     WHERE s.id = ? AND s.is_active AND p.status = 'ON_SALE' AND p.deleted_at IS NULL
       AND c.is_active AND (parent.id IS NULL OR parent.is_active)`, [skuId]);
  if (!sku) throw new AppError(404, "SKU_UNAVAILABLE", "该商品规格已下架或不可用。");
  if (count > 999 || sku.stock < count) throw new AppError(409, "STOCK_INSUFFICIENT", "商品库存不足。");
  return sku;
}

export const cartRouter = Router();
cartRouter.use(requireAuth);

cartRouter.get("/", async (request, response) => {
  const result = await rows<CartItem & { available: number; stock: number }>(pool,
    `SELECT c.id, c.sku_id AS skuId, c.quantity, c.selected, p.id AS productId, p.title, p.cover_url AS coverUrl,
            s.spec_summary AS specSummary, s.sku_code AS skuCode, s.price_cents AS priceCents, s.stock,
            (s.is_active AND p.status = 'ON_SALE' AND p.deleted_at IS NULL AND s.stock >= c.quantity
             AND category.is_active AND (parent.id IS NULL OR parent.is_active)) AS available
     FROM lm_cart_items c JOIN lm_product_skus s ON s.id = c.sku_id JOIN lm_products p ON p.id = s.product_id
     JOIN lm_categories category ON category.id = p.category_id LEFT JOIN lm_categories parent ON parent.id = category.parent_id
     WHERE c.user_id = ? ORDER BY c.id`, [requireUser(request).id]);
  response.json({ items: result.map((item) => ({ ...item, selected: Boolean(item.selected), available: Boolean(item.available) })) });
});

cartRouter.post("/items", async (request, response) => {
  const { id: userId } = requireUser(request);
  const body = parse(addBody, request.body);
  const result = await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    const [existing] = await rows<CartItem>(db, `SELECT ${dbItemFields} FROM lm_cart_items WHERE user_id = ? AND sku_id = ?`, [userId, body.skuId]);
    const count = (existing?.quantity ?? 0) + body.quantity;
    const sku = await checkStock(db, body.skuId, count);
    const selected = body.selected ?? (existing ? Boolean(existing.selected) : true);
    let id = existing?.id;
    if (existing) {
      await write(db, "UPDATE lm_cart_items SET quantity = ?, selected = ? WHERE id = ?", [count, selected, existing.id]);
    } else {
      id = (await write(db, "INSERT INTO lm_cart_items (user_id, sku_id, quantity, selected) VALUES (?, ?, ?, ?)",
        [userId, body.skuId, count, selected])).insertId;
    }
    await write(db, `INSERT INTO lm_purchase_logs (user_id, product_id, sku_id, action_type, amount_cents, detail_json, ip_address)
      VALUES (?, ?, ?, 'CART_ADD', ?, ?, ?)`, [userId, sku.productId, body.skuId, sku.priceCents * body.quantity,
      JSON.stringify({ quantity: body.quantity }), request.ip?.slice(0, 45) ?? null]);
    return { item: { id, skuId: body.skuId, quantity: count, selected }, created: !existing };
  });
  response.status(result.created ? 201 : 200).json(result.item);
});

cartRouter.patch("/items/:id", async (request, response) => {
  const { id: userId } = requireUser(request);
  const id = parse(idParam, request.params.id);
  const body = parse(editBody, request.body);
  const item = await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    const [before] = await rows<CartItem>(db, `SELECT ${dbItemFields} FROM lm_cart_items WHERE id = ? AND user_id = ?`, [id, userId]);
    if (!before) throw new AppError(404, "CART_ITEM_NOT_FOUND", "购物车商品不存在。");
    const count = body.quantity ?? before.quantity;
    if (body.quantity !== undefined || body.selected === true) await checkStock(db, before.skuId, count);
    const selected = body.selected ?? Boolean(before.selected);
    await write(db, "UPDATE lm_cart_items SET quantity = ?, selected = ? WHERE id = ?", [count, selected, id]);
    return { id, skuId: before.skuId, quantity: count, selected };
  });
  response.json(item);
});

cartRouter.delete("/items/:id", async (request, response) => {
  const { id: userId } = requireUser(request);
  const id = parse(idParam, request.params.id);
  await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    await write(db, "DELETE FROM lm_cart_items WHERE user_id = ? AND id = ?", [userId, id]);
  });
  response.sendStatus(204);
});

cartRouter.delete("/", async (request, response) => {
  const { id: userId } = requireUser(request);
  await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    await write(db, "DELETE FROM lm_cart_items WHERE user_id = ?", [userId]);
  });
  response.sendStatus(204);
});
