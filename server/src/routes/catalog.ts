import { randomBytes } from "node:crypto";
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { pool, rows, withTransaction, write } from "../config/db.ts";
import type { SqlValue } from "../config/db.ts";
import { cookieOptions, readToken } from "../middlewares/auth.ts";
import { AppError, idParam, pageQuery, pageResult, parse } from "../middlewares/http.ts";
import { contains } from "../services/commerce.ts";
import { publicReviews } from "../services/review.service.ts";

const deskTopicCodes = ["LM-SPU-01", "LM-SPU-02", "LM-SPU-03", "LM-SPU-06"] as const;

const productQuery = pageQuery.extend({
  keyword: z.string().trim().max(160).optional(),
  q: z.string().trim().max(160).optional(),
  categoryId: idParam.optional(),
  category: z.string().trim().min(1).max(100).optional(),
  topic: z.enum(["desk"]).optional(),
  minPriceCents: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()).optional(),
  maxPriceCents: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()).optional(),
  sort: z.enum(["default", "sales", "rating", "price_asc", "price_desc", "newest"]).default("default"),
}).refine((query) => (query.minPriceCents ?? 0) <= (query.maxPriceCents ?? Number.MAX_SAFE_INTEGER));

const sorts = new Map([
  ["default", "p.sales_count DESC, p.id ASC"],
  ["sales", "p.sales_count DESC, p.id ASC"],
  ["rating", "p.avg_rating DESC, p.review_count DESC, p.id ASC"],
  ["price_asc", "price.minPriceCents ASC, p.id ASC"],
  ["price_desc", "price.minPriceCents DESC, p.id ASC"],
  ["newest", "p.created_at DESC, p.id DESC"],
]);
const visitorCookie = "lm_visitor";
function browseContext(request: Request, response: Response) {
  let visitorId = readToken(request, visitorCookie);
  if (!visitorId) {
    visitorId = randomBytes(32).toString("hex");
    response.cookie(visitorCookie, visitorId, { ...cookieOptions(request), maxAge: 30 * 86_400_000 });
  }
  return [request.user?.id ?? null, visitorId, request.get("Referer")?.slice(0, 512) ?? null,
    request.ip?.slice(0, 45) ?? null, request.get("User-Agent")?.slice(0, 512) ?? null];
}

interface ProductSummary {
  id: number;
  avgRating: string;
  minPriceCents: number;
  maxPriceCents: number;
  totalStock: number | string;
  inStockSkuCount: number | string;
  singleSkuId: number | null;
  singleSkuSpecSummary: string | null;
  singleSkuPriceCents: number | null;
  singleSkuStock: number | null;
}

export const catalogRouter = Router();
catalogRouter.get("/categories", async (_request, response) => {
  response.json(await rows(pool, `SELECT c.id, c.parent_id AS parentId, c.name, c.slug, c.sort_order AS sortOrder
    FROM lm_categories c LEFT JOIN lm_categories p ON p.id = c.parent_id
    WHERE c.is_active AND (p.id IS NULL OR p.is_active) ORDER BY c.sort_order, c.id`));
});

catalogRouter.get("/products", async (request, response) => {
  const query = parse(productQuery, request.query);
  const keyword = query.keyword || query.q;
  const conditions = ["p.status = 'ON_SALE'", "p.deleted_at IS NULL", "c.is_active", "(parent.id IS NULL OR parent.is_active)"];
  const args: SqlValue[] = [];
  if (keyword) {
    conditions.push("(p.title LIKE ? ESCAPE '!' OR p.subtitle LIKE ? ESCAPE '!' OR p.brand LIKE ? ESCAPE '!')");
    args.push(contains(keyword), contains(keyword), contains(keyword));
  }
  if (query.categoryId) {
    conditions.push("(c.id = ? OR c.parent_id = ?)");
    args.push(query.categoryId, query.categoryId);
  }
  if (query.category) {
    conditions.push("(c.slug = ? OR parent.slug = ?)");
    args.push(query.category, query.category);
  }
  if (query.topic === "desk") {
    conditions.push(`p.spu_code IN (${deskTopicCodes.map(() => "?").join(", ")})`);
    args.push(...deskTopicCodes);
  }
  if (query.minPriceCents !== undefined) {
    conditions.push("price.minPriceCents >= ?");
    args.push(query.minPriceCents);
  }
  if (query.maxPriceCents !== undefined) {
    conditions.push("price.minPriceCents <= ?");
    args.push(query.maxPriceCents);
  }
  const from = `FROM lm_products p JOIN lm_categories c ON c.id = p.category_id
    LEFT JOIN lm_categories parent ON parent.id = c.parent_id
    JOIN (
      SELECT product_id,
             COALESCE(MIN(CASE WHEN stock > 0 THEN price_cents END), MIN(price_cents)) AS minPriceCents,
             COALESCE(MAX(CASE WHEN stock > 0 THEN price_cents END), MAX(price_cents)) AS maxPriceCents,
             SUM(stock) AS totalStock,
             SUM(CASE WHEN stock > 0 THEN 1 ELSE 0 END) AS inStockSkuCount,
             CASE WHEN SUM(CASE WHEN stock > 0 THEN 1 ELSE 0 END) = 1
                  THEN MAX(CASE WHEN stock > 0 THEN id END)
                  ELSE NULL END AS singleInStockSkuId
      FROM lm_product_skus
      WHERE is_active
      GROUP BY product_id
    ) price ON price.product_id = p.id
    LEFT JOIN lm_product_skus single_sku ON single_sku.id = price.singleInStockSkuId
    WHERE ${conditions.join(" AND ")}`;
  const [count] = await rows<{ total: number }>(pool, `SELECT COUNT(*) AS total ${from}`, args);
  const items = await rows<ProductSummary>(pool, `SELECT p.id, p.spu_code AS spuCode, p.title, p.subtitle, p.brand,
    c.id AS categoryId, c.name AS categoryName, p.cover_url AS coverUrl,
    price.minPriceCents, price.maxPriceCents, price.totalStock, price.inStockSkuCount,
    single_sku.id AS singleSkuId, single_sku.spec_summary AS singleSkuSpecSummary,
    single_sku.price_cents AS singleSkuPriceCents, single_sku.stock AS singleSkuStock,
    p.sales_count AS salesCount, p.view_count AS viewCount,
    p.avg_rating AS avgRating, p.review_count AS reviewCount ${from}
    ORDER BY ${sorts.get(query.sort)} LIMIT ? OFFSET ?`, [...args, query.pageSize, (query.page - 1) * query.pageSize]);
  await write(pool, `INSERT INTO lm_browse_logs
    (user_id, visitor_id, referrer, ip_address, user_agent, action_type, search_keyword)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, [...browseContext(request, response), keyword ? "SEARCH" : "LIST_VIEW", keyword ?? null]);
  response.json(pageResult(items.map(({
    singleSkuId, singleSkuSpecSummary, singleSkuPriceCents, singleSkuStock, totalStock, inStockSkuCount, avgRating, ...rest
  }) => ({
    ...rest,
    totalStock: Number(totalStock),
    inStockSkuCount: Number(inStockSkuCount),
    quickBuySku: singleSkuId !== null && singleSkuSpecSummary !== null && singleSkuPriceCents !== null && singleSkuStock !== null
      ? { id: singleSkuId, specSummary: singleSkuSpecSummary, priceCents: singleSkuPriceCents, stock: singleSkuStock }
      : null,
    avgRating: Number(avgRating),
  })), count.total, query.page, query.pageSize));
});

catalogRouter.get("/products/:id/reviews", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const { page, pageSize } = parse(pageQuery, request.query);
  response.json(await publicReviews(id, page, pageSize));
});
catalogRouter.get("/products/:id", async (request, response) => {
  const id = parse(idParam, request.params.id);
  const ctx = browseContext(request, response);
  const detail = await withTransaction(async (db) => {
    const [product] = await rows<ProductSummary & { viewCount: number; isFavorited: number }>(db,
      `SELECT p.id, p.spu_code AS spuCode, p.title, p.subtitle, p.brand, c.id AS categoryId, c.name AS categoryName,
       p.description, p.cover_url AS coverUrl, p.gallery_json AS gallery, p.attributes_json AS attributes,
       p.sales_count AS salesCount, p.view_count AS viewCount, p.avg_rating AS avgRating, p.review_count AS reviewCount,
       EXISTS(SELECT 1 FROM lm_favorites f WHERE f.user_id = ? AND f.product_id = p.id) AS isFavorited
       FROM lm_products p JOIN lm_categories c ON c.id = p.category_id
       LEFT JOIN lm_categories parent ON parent.id = c.parent_id
       WHERE p.id = ? AND p.status = 'ON_SALE' AND p.deleted_at IS NULL AND c.is_active
       AND (parent.id IS NULL OR parent.is_active)`, [request.user?.id ?? null, id]);
    if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "商品不存在或已下架。");
    const skus = await rows(db, `SELECT id, sku_code AS skuCode, spec_json AS specs, spec_summary AS specSummary,
      price_cents AS priceCents, original_price_cents AS originalPriceCents, stock
      FROM lm_product_skus WHERE product_id = ? AND is_active ORDER BY id`, [id]);
    await write(db, "UPDATE lm_products SET view_count = view_count + 1 WHERE id = ?", [id]);
    await write(db, `INSERT INTO lm_browse_logs
      (user_id, visitor_id, referrer, ip_address, user_agent, product_id, action_type)
      VALUES (?, ?, ?, ?, ?, ?, 'PRODUCT_DETAIL')`, [...ctx, id]);
    return { ...product, skus, viewCount: product.viewCount + 1, avgRating: Number(product.avgRating), isFavorited: Boolean(product.isFavorited) };
  });
  response.json(detail);
});

catalogRouter.get("/coupons/available", async (_request, response) => {
  response.json(await rows(pool, `SELECT code, title, discount_type AS discountType, discount_value AS discountValue,
    min_order_cents AS minOrderCents, max_discount_cents AS maxDiscountCents, ends_at AS endsAt
    FROM lm_coupons WHERE is_active AND starts_at <= NOW() AND ends_at > NOW()
    AND (total_quota IS NULL OR used_count < total_quota) ORDER BY min_order_cents, id`));
});
