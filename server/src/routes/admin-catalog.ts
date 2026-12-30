import { stat } from "node:fs/promises";
import { Router } from "express";
import { z } from "zod";
import { hasMysqlCode, pool, rows, withTransaction, write } from "../config/db.ts";
import type { SqlValue } from "../config/db.ts";
import { AppError, idParam, pageQuery, pageResult, parse, positiveId } from "../middlewares/http.ts";
import { limitAttempts } from "../middlewares/rateLimit.ts";
import { productImagePath, receiveImage, saveProductImage } from "../middlewares/upload.ts";
import { contains } from "../services/commerce.ts";

const statuses = z.enum(["DRAFT", "ON_SALE", "OFF_SHELF"]);
const keyword = z.string().trim().max(160).optional();
const productQuery = pageQuery.extend({
  keyword,
  status: statuses.optional(),
  categoryId: idParam.optional(),
  lowStock: z.enum(["1", "true"]).optional(),
});
const tokenCode = z.string().trim().min(1).max(40).regex(/^[A-Z0-9_-]+$/i).transform((value) => value.toUpperCase());
const currency = z.int().min(0).max(4_294_967_295);
const stockCount = z.int().min(0).max(2_147_483_647);
const skuBody = z.object({
  id: positiveId.optional(), skuCode: tokenCode, specSummary: z.string().trim().min(1).max(160),
  specs: z.record(z.string().trim().min(1).max(50), z.string().trim().min(1).max(80))
    .refine((value) => Object.keys(value).length <= 20),
  priceCents: currency, originalPriceCents: currency.nullable(), costCents: currency,
  stock: stockCount, expectedStock: stockCount.optional(), lowStockThreshold: stockCount, isActive: z.boolean(),
}).refine((value) => value.originalPriceCents === null || value.originalPriceCents >= value.priceCents);
const imagePath = z.string().regex(productImagePath);
const productBody = z.object({
  spuCode: tokenCode, categoryId: positiveId, title: z.string().trim().min(1).max(180),
  subtitle: z.string().trim().max(255).nullable(), brand: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(12000), status: statuses, coverUrl: imagePath.nullable(),
  gallery: z.array(imagePath).max(10).refine((value) => new Set(value).size === value.length),
  attributes: z.record(z.string().trim().min(1).max(50), z.string().trim().min(1).max(160))
    .refine((value) => Object.keys(value).length <= 30).optional(),
  skus: z.array(skuBody).min(1).max(100).refine((value) => {
    const ids = value.flatMap((sku) => sku.id === undefined ? [] : [sku.id]);
    return new Set(ids).size === ids.length && new Set(value.map((sku) => sku.skuCode)).size === value.length;
  }),
});
const stockBody = z.object({ stock: stockCount, expectedStock: stockCount });
const categoryBody = z.object({
  name: z.string().trim().min(1).max(80), slug: z.string().trim().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i).transform((value) => value.toLowerCase()),
  parentId: positiveId.nullable(), sortOrder: z.int().min(-100_000).max(100_000), isActive: z.boolean(),
});
const couponBody = z.object({
  code: tokenCode, title: z.string().trim().min(1).max(100), discountType: z.enum(["FIXED", "PERCENT"]),
  discountValue: currency.min(1), minOrderCents: currency, maxDiscountCents: currency.nullable(),
  totalQuota: currency.nullable(), startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }),
  isActive: z.boolean(),
}).refine((value) => Date.parse(value.startsAt) < Date.parse(value.endsAt) &&
  (value.discountType === "FIXED" || value.discountValue <= 100));

async function unique<T>(action: () => Promise<T>) {
  try { return await action(); }
  catch (error) {
    if (hasMysqlCode(error, "ER_DUP_ENTRY")) throw new AppError(409, "CODE_IN_USE", "编号或标识已被使用。");
    throw error;
  }
}
function productMissing() { return new AppError(404, "PRODUCT_NOT_FOUND", "商品不存在或已移除。"); }

type ProductInput = z.output<typeof productBody>;
type CategoryInput = z.output<typeof categoryBody>;
type CouponInput = z.output<typeof couponBody>;
const productFields = `p.id, p.spu_code AS spuCode, p.category_id AS categoryId, c.name AS categoryName,
  p.title, p.subtitle, p.brand, p.cover_url AS coverUrl, p.status, p.created_at AS createdAt`;
const skuFields = `id, sku_code AS skuCode, spec_summary AS specSummary, spec_json AS specs, price_cents AS priceCents,
  original_price_cents AS originalPriceCents, cost_cents AS costCents, stock, low_stock_threshold AS lowStockThreshold,
  is_active AS isActive`;

async function productDetail(id: number) {
  const [product] = await rows(pool, `SELECT ${productFields}, p.description, COALESCE(p.gallery_json, JSON_ARRAY()) AS gallery,
    COALESCE(p.attributes_json, JSON_OBJECT()) AS attributes FROM lm_products p JOIN lm_categories c ON c.id = p.category_id
    WHERE p.id = ? AND p.deleted_at IS NULL`, [id]);
  if (!product) throw productMissing();
  return { ...product, skus: await rows(pool, `SELECT ${skuFields} FROM lm_product_skus WHERE product_id = ? ORDER BY id`, [id]) };
}

async function verifyProductImages(body: ProductInput) {
  const images = [...body.gallery, ...(body.coverUrl ? [body.coverUrl] : [])].filter((url) => url.startsWith("/uploads/products/"));
  for (const url of new Set(images)) {
    try {
      const file = await stat(new URL("../../" + url.slice(1), import.meta.url));
      if (file.isFile()) continue;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    throw new AppError(400, "PRODUCT_IMAGE_MISSING", "图片文件不存在，请重新上传。");
  }
}

async function saveProduct(body: ProductInput, productId?: number) {
  await verifyProductImages(body);
  const id = await unique(() => withTransaction(async (db) => {
    const existing = productId === undefined ? [] : await rows<{ id: number; stock: number; isActive: number }>(db,
      `SELECT id, stock, is_active AS isActive FROM lm_product_skus WHERE product_id = ? ORDER BY id FOR UPDATE`, [productId]);
    if (productId !== undefined) {
      const [record] = await rows(db, "SELECT id FROM lm_products WHERE id = ? AND deleted_at IS NULL FOR UPDATE", [productId]);
      if (!record) throw productMissing();
    }
    const [category] = await rows<{ active: number }>(db, `SELECT (c.is_active AND (p.id IS NULL OR p.is_active)) AS active
      FROM lm_categories c LEFT JOIN lm_categories p ON p.id = c.parent_id WHERE c.id = ? FOR SHARE`, [body.categoryId]);
    if (!category || (body.status === "ON_SALE" && !category.active)) {
      throw new AppError(409, "CATEGORY_UNAVAILABLE", "请选择有效分类。上架商品的分类必须启用。");
    }
    for (const sku of body.skus) {
      if (sku.id !== undefined && !existing.some((row) => row.id === sku.id)) {
        throw new AppError(400, "SKU_MISMATCH", "规格不属于当前商品。");
      }
    }
    const active = body.skus.some((sku) => sku.isActive) ||
      existing.some((sku) => sku.isActive && !body.skus.some((input) => input.id === sku.id));
    if (body.status === "ON_SALE" && !active) throw new AppError(409, "NO_ACTIVE_SKU", "上架商品至少需要一个启用规格。");
    const fields: SqlValue[] = [body.spuCode, body.categoryId, body.title, body.subtitle, body.brand, body.coverUrl,
      JSON.stringify(body.gallery), body.description, body.attributes === undefined ? null : JSON.stringify(body.attributes), body.status];
    const savedId = productId ?? (await write(db, `INSERT INTO lm_products
      (spu_code, category_id, title, subtitle, brand, cover_url, gallery_json, description, attributes_json, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, fields)).insertId;
    if (productId !== undefined) await write(db, `UPDATE lm_products SET spu_code = ?, category_id = ?, title = ?, subtitle = ?,
      brand = ?, cover_url = ?, gallery_json = ?, description = ?, attributes_json = COALESCE(?, attributes_json), status = ? WHERE id = ?`,
    [...fields, productId]);

    for (const sku of body.skus) {
      const values: SqlValue[] = [sku.skuCode, sku.specSummary, JSON.stringify(sku.specs), sku.priceCents,
        sku.originalPriceCents, sku.costCents, sku.lowStockThreshold, sku.isActive];
      if (sku.id === undefined) {
        await write(db, `INSERT INTO lm_product_skus
          (sku_code, spec_summary, spec_json, price_cents, original_price_cents, cost_cents, low_stock_threshold, is_active, stock, product_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, sku.stock, savedId]);
      } else {
        const prior = existing.find((row) => row.id === sku.id)!;
        const changingStock = sku.expectedStock !== undefined && sku.stock !== sku.expectedStock;
        if (changingStock && prior.stock !== sku.expectedStock) {
          throw new AppError(409, "STOCK_CHANGED", `规格 ${sku.skuCode} 的库存已变更，请刷新后再调整。`);
        }
        await write(db, `UPDATE lm_product_skus SET sku_code = ?, spec_summary = ?, spec_json = ?, price_cents = ?,
          original_price_cents = ?, cost_cents = ?, low_stock_threshold = ?, is_active = ?, stock = ? WHERE id = ?`,
        [...values, changingStock ? sku.stock : prior.stock, sku.id]);
      }
    }
    return savedId;
  }));
  return productDetail(id);
}

async function saveCategory(body: CategoryInput, id?: number) {
  return unique(() => withTransaction(async (db) => {
    const all = await rows<{ id: number; parentId: number | null }>(db,
      "SELECT id, parent_id AS parentId FROM lm_categories ORDER BY id FOR UPDATE");
    if (id !== undefined && !all.some((row) => row.id === id)) throw new AppError(404, "CATEGORY_NOT_FOUND", "分类不存在。");
    if (body.parentId !== null && (body.parentId === id ||
        !all.some((row) => row.id === body.parentId && row.parentId === null) ||
        (id !== undefined && all.some((row) => row.parentId === id)))) {
      throw new AppError(409, "CATEGORY_HIERARCHY", "分类最多两级，已有子分类的目录须保留为一级分类。");
    }
    const fields = [body.name, body.slug, body.parentId, body.sortOrder, body.isActive];
    if (id === undefined) {
      id = (await write(db, "INSERT INTO lm_categories (name, slug, parent_id, sort_order, is_active) VALUES (?, ?, ?, ?, ?)", fields)).insertId;
    } else {
      await write(db, "UPDATE lm_categories SET name = ?, slug = ?, parent_id = ?, sort_order = ?, is_active = ? WHERE id = ?", [...fields, id]);
    }
    return { ...body, id };
  }));
}

const couponFields = `id, code, title, discount_type AS discountType, discount_value AS discountValue,
  min_order_cents AS minOrderCents, max_discount_cents AS maxDiscountCents, total_quota AS totalQuota,
  used_count AS usedCount, starts_at AS startsAt, ends_at AS endsAt, is_active AS isActive`;

async function saveCoupon(body: CouponInput, id?: number) {
  return unique(() => withTransaction(async (db) => {
    const fields: SqlValue[] = [body.code, body.title, body.discountType, body.discountValue, body.minOrderCents,
      body.maxDiscountCents, body.totalQuota, new Date(body.startsAt), new Date(body.endsAt), body.isActive];
    if (id === undefined) {
      id = (await write(db, `INSERT INTO lm_coupons
        (code, title, discount_type, discount_value, min_order_cents, max_discount_cents, total_quota, starts_at, ends_at, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, fields)).insertId;
    } else {
      const [prior] = await rows<{ usedCount: number }>(db, "SELECT used_count AS usedCount FROM lm_coupons WHERE id = ? FOR UPDATE", [id]);
      if (!prior) throw new AppError(404, "COUPON_NOT_FOUND", "优惠券不存在。");
      if (body.totalQuota !== null && body.totalQuota < prior.usedCount) throw new AppError(409, "INVALID_QUOTA", "总名额不能小于已使用数量。");
      await write(db, `UPDATE lm_coupons SET code = ?, title = ?, discount_type = ?, discount_value = ?, min_order_cents = ?,
        max_discount_cents = ?, total_quota = ?, starts_at = ?, ends_at = ?, is_active = ? WHERE id = ?`, [...fields, id]);
    }
    const [coupon] = await rows(db, `SELECT ${couponFields} FROM lm_coupons WHERE id = ?`, [id]);
    return coupon;
  }));
}

export const adminCatalogRouter = Router();
adminCatalogRouter.post("/upload", limitAttempts(40, 60_000), receiveImage, async (request, response) => {
  response.status(201).json({ url: await saveProductImage(request.file) });
});
adminCatalogRouter.get("/products", async (request, response) => {
  const q = parse(productQuery, request.query);
  const filters = ["p.deleted_at IS NULL"];
  const args: SqlValue[] = [];
  if (q.keyword) { filters.push("(p.title LIKE ? ESCAPE '!' OR p.spu_code LIKE ? ESCAPE '!')"); args.push(contains(q.keyword), contains(q.keyword)); }
  if (q.status) { filters.push("p.status = ?"); args.push(q.status); }
  if (q.categoryId) { filters.push("(c.id = ? OR c.parent_id = ?)"); args.push(q.categoryId, q.categoryId); }
  if (q.lowStock) {
    filters.push("p.status = 'ON_SALE'", "c.is_active", "(parent.id IS NULL OR parent.is_active)",
      "EXISTS (SELECT 1 FROM lm_product_skus s WHERE s.product_id = p.id AND s.is_active AND s.stock <= s.low_stock_threshold)");
  }
  const from = `FROM lm_products p JOIN lm_categories c ON c.id = p.category_id
    LEFT JOIN lm_categories parent ON parent.id = c.parent_id WHERE ${filters.join(" AND ")}`;
  const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total ${from}`, args);
  const items = await rows(pool, `SELECT ${productFields},
    (SELECT COUNT(*) FROM lm_product_skus WHERE product_id = p.id) AS skuCount,
    (SELECT MIN(price_cents) FROM lm_product_skus WHERE product_id = p.id AND is_active) AS minPriceCents,
    (SELECT SUM(stock) FROM lm_product_skus WHERE product_id = p.id AND is_active) AS stock,
    (SELECT COUNT(*) FROM lm_product_skus WHERE product_id = p.id AND is_active AND stock <= low_stock_threshold) AS lowStockSkuCount
    ${from} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, [...args, q.pageSize, (q.page - 1) * q.pageSize]);
  response.json(pageResult(items, count.total, q.page, q.pageSize));
});
adminCatalogRouter.get("/products/:id", async (request, response) => {
  response.json(await productDetail(parse(idParam, request.params.id)));
});
adminCatalogRouter.post("/products", async (request, response) => {
  response.status(201).json(await saveProduct(parse(productBody, request.body)));
});
adminCatalogRouter.put("/products/:id", async (request, response) => {
  response.json(await saveProduct(parse(productBody, request.body), parse(idParam, request.params.id)));
});
adminCatalogRouter.patch("/products/:id/status", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const { status } = parse(z.object({ status: statuses }), request.body);
  await withTransaction(async (db) => {
    const skus = await rows(db, "SELECT id FROM lm_product_skus WHERE product_id = ? AND is_active ORDER BY id FOR UPDATE", [id]);
    const [product] = await rows<{ active: number }>(db, `SELECT (c.is_active AND (parent.id IS NULL OR parent.is_active)) AS active
      FROM lm_products p JOIN lm_categories c ON c.id = p.category_id LEFT JOIN lm_categories parent ON parent.id = c.parent_id
      WHERE p.id = ? AND p.deleted_at IS NULL FOR UPDATE`, [id]);
    if (!product) throw productMissing();
    if (status === "ON_SALE" && (!product.active || !skus.length)) throw new AppError(409, "NOT_SELLABLE", "上架前请启用分类和至少一个规格。");
    await write(db, "UPDATE lm_products SET status = ? WHERE id = ?", [status, id]);
  });
  response.sendStatus(204);
});
adminCatalogRouter.patch("/products/:id/skus/:skuId/stock", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const skuId = parse(idParam, request.params.skuId);
  const body = parse(stockBody, request.body);
  const result = await write(pool, `UPDATE lm_product_skus s JOIN lm_products p ON p.id = s.product_id
    SET s.stock = ? WHERE s.id = ? AND p.id = ? AND p.deleted_at IS NULL AND s.stock = ?`, [body.stock, skuId, id, body.expectedStock]);
  if (!result.affectedRows) throw new AppError(409, "STOCK_CHANGED", "库存或商品状态已变更，请刷新后再操作。");
  response.sendStatus(204);
});
adminCatalogRouter.delete("/products/:id", async (request, response) => {
  const result = await write(pool, "UPDATE lm_products SET status = 'OFF_SHELF', deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL", [parse(idParam, request.params.id)]);
  if (!result.affectedRows) throw productMissing();
  response.sendStatus(204);
});

export function isCategoryReferenceError(error: unknown) {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return code === "ER_ROW_IS_REFERENCED" || code === "ER_ROW_IS_REFERENCED_2";
}

function categoryDeleteReasons(counts: { productCount: number; archivedProductCount: number; descendantCount: number }) {
  const reasons: string[] = [];
  if (counts.productCount > 0) reasons.push(`有 ${counts.productCount} 件商品`);
  if (counts.archivedProductCount > 0) reasons.push(`有 ${counts.archivedProductCount} 件已移除商品`);
  if (counts.descendantCount > 0) reasons.push(`含 ${counts.descendantCount} 个子分类`);
  return reasons;
}

adminCatalogRouter.get("/categories", async (_request, response) => {
  const categories = await rows<{
    id: number; parentId: number | null; name: string; slug: string; sortOrder: number;
    isActive: number; productCount: number; archivedProductCount: number;
  }>(pool, `SELECT c.id, c.parent_id AS parentId, c.name, c.slug, c.sort_order AS sortOrder, c.is_active AS isActive,
    (SELECT COUNT(*) FROM lm_products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS productCount,
    (SELECT COUNT(*) FROM lm_products p WHERE p.category_id = c.id AND p.deleted_at IS NOT NULL) AS archivedProductCount
    FROM lm_categories c ORDER BY COALESCE(c.parent_id, c.id), c.parent_id IS NOT NULL, c.sort_order, c.id`);
  const descendantRows = await rows<{ id: number; descendantCount: number }>(pool, `WITH RECURSIVE tree AS (
    SELECT id AS root_id, id AS child_id FROM lm_categories
    UNION ALL
    SELECT tree.root_id, child.id FROM tree JOIN lm_categories child ON child.parent_id = tree.child_id
  ) SELECT root_id AS id, COUNT(*) - 1 AS descendantCount FROM tree GROUP BY root_id`);
  const descendants = new Map(descendantRows.map((item) => [Number(item.id), Number(item.descendantCount)]));
  response.json(categories.map((category) => {
    const counts = {
      productCount: Number(category.productCount),
      archivedProductCount: Number(category.archivedProductCount),
      descendantCount: descendants.get(Number(category.id)) ?? 0,
    };
    const reasons = categoryDeleteReasons(counts);
    return {
      ...category,
      productCount: counts.productCount,
      archivedProductCount: counts.archivedProductCount,
      descendantCount: counts.descendantCount,
      canDelete: reasons.length === 0,
      deleteBlockedReason: reasons.length ? reasons.join("，") : null,
    };
  }));
});
adminCatalogRouter.post("/categories", async (request, response) => {
  response.status(201).json(await saveCategory(parse(categoryBody, request.body)));
});
adminCatalogRouter.put("/categories/:id", async (request, response) => {
  response.json(await saveCategory(parse(categoryBody, request.body), parse(idParam, request.params.id)));
});
adminCatalogRouter.delete("/categories/:id", async (request, response) => {
  const id = parse(idParam, request.params.id);
  try {
    await withTransaction(async (db) => {
      const [category] = await rows(db, "SELECT id FROM lm_categories WHERE id = ? FOR UPDATE", [id]);
      if (!category) throw new AppError(404, "CATEGORY_NOT_FOUND", "分类不存在。");
      const [products] = await rows<{ productCount: number; archivedProductCount: number }>(db, `SELECT
        (SELECT COUNT(*) FROM lm_products p WHERE p.category_id = ? AND p.deleted_at IS NULL) AS productCount,
        (SELECT COUNT(*) FROM lm_products p WHERE p.category_id = ? AND p.deleted_at IS NOT NULL) AS archivedProductCount`,
      [id, id]);
      const [descendants] = await rows<{ total: number }>(db, `WITH RECURSIVE descendants AS (
        SELECT id FROM lm_categories WHERE parent_id = ?
        UNION ALL
        SELECT child.id FROM lm_categories child JOIN descendants d ON child.parent_id = d.id
      ) SELECT COUNT(*) AS total FROM descendants`, [id]);
      const counts = {
        productCount: Number(products.productCount),
        archivedProductCount: Number(products.archivedProductCount),
        descendantCount: Number(descendants.total),
      };
      const reasons = categoryDeleteReasons(counts);
      if (reasons.length) {
        throw new AppError(409, "CATEGORY_IN_USE", `${reasons.join("，")}，不能删除；可先停用。`);
      }
      const result = await write(db, "DELETE FROM lm_categories WHERE id = ?", [id]);
      if (!result.affectedRows) throw new AppError(404, "CATEGORY_NOT_FOUND", "分类不存在。");
    });
  } catch (error) {
    if (isCategoryReferenceError(error)) {
      throw new AppError(409, "CATEGORY_IN_USE", "分类仍有商品或子分类，不能删除；可先停用。");
    }
    throw error;
  }
  response.sendStatus(204);
});

adminCatalogRouter.get("/coupons", async (_request, response) => {
  response.json(await rows(pool, `SELECT ${couponFields} FROM lm_coupons ORDER BY id DESC`));
});
adminCatalogRouter.post("/coupons", async (request, response) => {
  response.status(201).json(await saveCoupon(parse(couponBody, request.body)));
});
adminCatalogRouter.put("/coupons/:id", async (request, response) => {
  response.json(await saveCoupon(parse(couponBody, request.body), parse(idParam, request.params.id)));
});
adminCatalogRouter.delete("/coupons/:id", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const disposition = await withTransaction(async (db) => {
    const [coupon] = await rows(db, "SELECT id FROM lm_coupons WHERE id = ? FOR UPDATE", [id]);
    if (!coupon) throw new AppError(404, "COUPON_NOT_FOUND", "优惠券不存在。");
    const [order] = await rows(db, "SELECT id FROM lm_orders WHERE coupon_id = ? LIMIT 1", [id]);
    if (order) {
      await write(db, "UPDATE lm_coupons SET is_active = FALSE WHERE id = ?", [id]);
      return "disabled";
    }
    await write(db, "DELETE FROM lm_coupons WHERE id = ?", [id]);
    return "deleted";
  });
  response.json({ disposition });
});
