import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { after, before, test } from "node:test";
import bcrypt from "bcryptjs";

process.env.NODE_ENV = "test";
process.env.MAIL_MODE = "mock";
const { app } = await import("../src/app.ts");
const { pool, rows, write } = await import("../src/config/db.ts");
const { expireOrder } = await import("../src/services/order.service.ts");

const key = randomBytes(5).toString("hex");
const domain = `${key}.example.test`;
const password = "FixturePassword2026";
const address = {
  recipientName: "测试顾客", phone: "00000000000", province: "广东省", city: "广州市", district: "天河区", detail: "集成测试地址",
};
const buyers = [];
const uploaded = [];
const productImages = [];
const couponCode = "FIX-" + key;
const directCouponCode = "FIXD-" + key;
const submissionCouponCode = "FIXS-" + key;
const quoteCouponCode = "FIXQ-" + key;
const lookupCouponCode = "FIXL-" + key;
const quoteQuotaCouponCode = "FIXQQ-" + key;
let server, base, staff, categoryId, productId, lowProductId, regularSku, scarceSku;
let nestedCategory;

async function request(path, { method = "GET", body, cookie, headers, expect = 200 } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (expect !== null) assert.equal(response.status, expect, `${method} ${path}: ${text}`);
  return { status: response.status, data: text ? JSON.parse(text) : undefined, headers: response.headers };
}

function addAddress(user, details = address) {
  return request("/addresses", { method: "POST", body: details, cookie: user.cookie, expect: 201 }).then(({ data }) => data);
}

async function signIn(email) {
  const login = await request("/auth/login", { method: "POST", body: { email, password } });
  return { ...login.data, cookie: login.headers.get("set-cookie").split(";")[0], cookieHeader: login.headers.get("set-cookie") };
}

async function addCart(user, skuId, quantity, expect = 201) {
  const { data } = await request("/cart/items", { method: "POST", cookie: user.cookie, body: { skuId, quantity }, expect });
  return data;
}

function checkout(user, cartId, extra = {}, expect = 201) {
  return request("/orders", { method: "POST", cookie: user.cookie, expect,
    body: { addressId: user.addressId, cartItemIds: [cartId], ...extra } });
}

async function stock(skuId) {
  const [sku] = await rows(pool, "SELECT stock FROM lm_product_skus WHERE id = ?", [skuId]);
  return sku.stock;
}

async function usedCoupons() {
  const [coupon] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [couponCode]);
  return coupon.used;
}

async function upload(cookie, file, filename, status = 201) {
  const data = new FormData();
  data.append("image", file, filename);
  const response = await fetch(base + "/reviews/upload", { method: "POST", headers: { Cookie: cookie }, body: data });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  if (status === 201) uploaded.push(result.url.split("/").at(-1));
  return result;
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}/api`;
  categoryId = (await write(pool, "INSERT INTO lm_categories (name, slug) VALUES (?, ?)", ["集成分类", "fixture-" + key])).insertId;
  const products = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '仅用于集成测试', 'ON_SALE')`,
  [categoryId, "FIX-R-" + key, "样本键盘 " + key]);
  productId = products.insertId;
  lowProductId = (await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '库存并发测试', 'ON_SALE')`, [categoryId, "FIX-S-" + key, "样本支架 " + key])).insertId;
  async function sku(pid, code, price, available) {
    return (await write(pool, `INSERT INTO lm_product_skus
      (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
      VALUES (?, ?, JSON_OBJECT('颜色', '灰'), '灰', ?, 50, ?)`, [pid, code, price, available])).insertId;
  }
  regularSku = await sku(productId, "FIX-R-" + key, 32900, 20);
  scarceSku = await sku(lowProductId, "FIX-S-" + key, 4900, 2);
  await write(pool, `INSERT INTO lm_coupons (code, title, discount_type, discount_value, min_order_cents, total_quota, starts_at, ends_at)
    VALUES (?, '集成测试券', 'FIXED', 2000, 19900, 1, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY),
           (?, '立即购买测试券', 'FIXED', 2000, 19900, 5, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY),
           (?, '幂等提交测试券', 'FIXED', 1000, 0, 1, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY),
           (?, '报价绑定测试券', 'FIXED', 1000, 0, 10, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY),
           (?, '报价名额测试券', 'FIXED', 500, 0, 1, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY),
           (?, '只读查询测试券', 'FIXED', 1000, 0, 3, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY)`,
  [couponCode, directCouponCode, submissionCouponCode, quoteCouponCode, quoteQuotaCouponCode, lookupCouponCode]);
  const staffEmail = "staff@" + domain;
  await write(pool, "INSERT INTO lm_users (email, nickname, password_hash, role) VALUES (?, '订单管理员', ?, 'STAFF')",
    [staffEmail, await bcrypt.hash(password, 10)]);
  staff = await signIn(staffEmail);

  for (let index = 0; index < 7; index++) {
    const email = "buyer" + index + "@" + domain;
    const created = await request("/auth/register", { method: "POST", body: { email, nickname: "集成顾客", password }, expect: 201 });
    assert.ok(created.data.id);
    const user = await signIn(email);
    const saved = await addAddress(user);
    assert.equal(saved.isDefault, 1);
    buyers.push({ ...user, addressId: saved.id });
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  try {
    const emailPattern = "%@" + domain;
    const fixtureUsers = "SELECT id FROM lm_users WHERE email LIKE ?";
    const fixtureOrders = `SELECT id FROM lm_orders WHERE user_id IN (${fixtureUsers})`;
    for (const table of ["lm_email_outbox", "lm_order_events", "lm_reviews", "lm_order_items"]) {
      await write(pool, `DELETE FROM ${table} WHERE order_id IN (${fixtureOrders})`, [emailPattern]);
    }
    await write(pool, `DELETE FROM lm_purchase_logs WHERE user_id IN (${fixtureUsers})`, [emailPattern]);
    await write(pool, `DELETE FROM lm_browse_logs WHERE user_id IN (${fixtureUsers})`, [emailPattern]);
    await write(pool, `DELETE FROM lm_orders WHERE user_id IN (${fixtureUsers})`, [emailPattern]);
    await write(pool, "DELETE FROM lm_users WHERE email LIKE ?", [emailPattern]);
    await write(pool, "DELETE FROM lm_coupons WHERE code IN (?, ?, ?, ?, ?, ?)", [couponCode, directCouponCode, submissionCouponCode, quoteCouponCode, quoteQuotaCouponCode, lookupCouponCode]);
    if (categoryId) {
      await write(pool, "DELETE FROM lm_product_skus WHERE product_id IN (SELECT id FROM lm_products WHERE category_id IN (?, ?))", [categoryId, nestedCategory ?? categoryId]);
      await write(pool, "DELETE FROM lm_products WHERE category_id IN (?, ?)", [categoryId, nestedCategory ?? categoryId]);
      if (nestedCategory) await write(pool, "DELETE FROM lm_categories WHERE id = ?", [nestedCategory]);
      await write(pool, "DELETE FROM lm_categories WHERE id = ?", [categoryId]);
    }
  } finally {
    try {
      for (const name of uploaded) {
        await rm(new URL("../uploads/reviews/" + name, import.meta.url), { force: true });
        await rm(new URL("../uploads/reviews/.owners/" + name, import.meta.url), { force: true });
      }
      for (const name of productImages) await rm(new URL("../uploads/products/" + name, import.meta.url), { force: true });
    } finally {
      await pool.end();
    }
  }
});

test("注册、会话摘要、Cookie、安全角色校验与注销", async () => {
  const buyer = buyers[0];
  const [account] = await rows(pool, "SELECT password_hash AS passwordHash FROM lm_users WHERE id = ?", [buyer.id]);
  assert.match(account.passwordHash, /^\$2[ab]\$/);
  assert.equal(await bcrypt.compare(password, account.passwordHash), true);
  assert.match(buyer.cookieHeader, /HttpOnly/i);
  assert.match(buyer.cookieHeader, /SameSite=Lax/i);
  const [session] = await rows(pool, "SELECT token_hash AS tokenHash FROM lm_user_sessions WHERE user_id = ?", [buyer.id]);
  assert.equal(session.tokenHash, createHash("sha256").update(buyer.cookie.split("=")[1]).digest("hex"));
  const { data: me } = await request("/auth/me", { cookie: buyer.cookie });
  assert.equal(me.id, buyer.id);
  assert.equal(me.passwordHash, undefined);
  await request("/admin/orders", { cookie: buyer.cookie, expect: 403 });
  await request("/admin/orders", { cookie: staff.cookie });

  const separateSession = await signIn(buyer.email);
  await request("/auth/logout", { method: "POST", cookie: separateSession.cookie, expect: 204 });
  await request("/auth/me", { cookie: separateSession.cookie, expect: 401 });
  const [remaining] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_user_sessions WHERE user_id = ?", [buyer.id]);
  assert.equal(remaining.total, 1);
});

test("商品分类、分页、价格排序、搜索与访客浏览日志", async () => {
  const cookie = buyers[0].cookie;
  const { data: page } = await request(`/catalog/products?categoryId=${categoryId}&pageSize=1&sort=price_asc`, { cookie });
  assert.deepEqual([page.total, page.totalPages, page.items[0].id], [2, 2, lowProductId]);
  const { data: matches } = await request(`/catalog/products?keyword=${key}&minPriceCents=30000&sort=rating`, { cookie });
  assert.equal(matches.items[0].id, productId);
  const { data: detail } = await request(`/catalog/products/${productId}`, { cookie });
  assert.equal(detail.skus[0].id, regularSku);
  assert.equal(detail.skus[0].costCents, undefined);
  const actions = await rows(pool, "SELECT action_type AS action FROM lm_browse_logs WHERE user_id = ? ORDER BY id", [buyers[0].id]);
  assert.deepEqual(actions.map(({ action }) => action), ["LIST_VIEW", "SEARCH", "PRODUCT_DETAIL"]);
});

test("地址归属和默认地址，购物车累加、库存和勾选", async () => {
  const user = buyers[0];
  const other = buyers[1];
  const revised = await addAddress(user, { ...address, detail: "第二地址" });
  await request(`/addresses/${revised.id}`, { method: "PATCH", cookie: other.cookie, body: { detail: "其他顾客地址" }, expect: 404 });
  await request(`/addresses/${revised.id}/default`, { method: "POST", cookie: user.cookie, expect: 204 });
  const { data: addresses } = await request("/addresses", { cookie: user.cookie });
  assert.equal(addresses[0].id, revised.id);
  await request(`/addresses/${revised.id}`, { method: "DELETE", cookie: user.cookie, expect: 204 });
  const { data: remaining } = await request("/addresses", { cookie: user.cookie });
  assert.equal(remaining[0].isDefault, 1);
  const cart = await addCart(user, regularSku, 1);
  assert.equal((await addCart(user, regularSku, 1, 200)).quantity, 2);
  await request(`/cart/items/${cart.id}`, { method: "PATCH", cookie: user.cookie, body: { quantity: 99 }, expect: 409 });
  await request(`/cart/items/${cart.id}`, { method: "PATCH", cookie: user.cookie, body: { selected: false } });
  const { data } = await request("/cart", { cookie: user.cookie });
  assert.equal(data.items[0].selected, false);
  await checkout(user, cart.id, {}, 409);
  await request("/cart", { method: "DELETE", cookie: user.cookie, expect: 204 });
  const [logs] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_purchase_logs WHERE user_id = ? AND action_type = 'CART_ADD'", [user.id]);
  assert.equal(logs.total, 2);
});

test("下单按后台重算优惠与会员折扣，取消只回滚一次", async () => {
  const user = buyers[0];
  await write(pool, "UPDATE lm_users SET member_tier = 'SILVER', total_spent_cents = 50000 WHERE id = ?", [user.id]);
  const cart = await addCart(user, regularSku, 1);
  const body = { addressId: user.addressId, cartItemIds: [cart.id], couponCode, payableAmountCents: 1 };
  const { data: preview } = await request("/orders/preview", { method: "POST", cookie: user.cookie, body });
  assert.deepEqual([preview.subtotalCents, preview.couponDiscountCents, preview.memberDiscountCents, preview.payableAmountCents],
    [32900, 2000, 618, 30282]);
  const { data: order } = await checkout(user, cart.id, { couponCode, payableAmountCents: 1 });
  assert.equal(order.payableAmountCents, preview.payableAmountCents);
  assert.equal(await stock(regularSku), 19);
  assert.equal(await usedCoupons(), 1);
  await request(`/orders/${order.orderNo}`, { cookie: buyers[1].cookie, expect: 404 });
  const cancels = await Promise.all(Array.from({ length: 2 }, () =>
    request(`/orders/${order.orderNo}/cancel`, { method: "POST", cookie: user.cookie })));
  assert.ok(cancels.every(({ data }) => data.status === "CANCELLED"));
  assert.equal(await stock(regularSku), 20);
  assert.equal(await usedCoupons(), 0);
  const [events] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_events WHERE order_id = ? AND to_status = 'CANCELLED'", [order.id]);
  assert.equal(events.total, 1);
});

test("5 次并发下单只卖出 2 件，库存不超卖", async () => {
  const contenders = buyers.slice(0, 5);
  const carts = await Promise.all(contenders.map((user) => addCart(user, scarceSku, 1)));
  const orders = await Promise.all(contenders.map((user, index) => checkout(user, carts[index].id, {}, null)));
  assert.deepEqual(orders.map((order) => order.status).sort(), [201, 201, 409, 409, 409]);
  assert.equal(await stock(scarceSku), 0);
});

test("付款、发货和收货邮件只入库一次，收货升级，收藏与评价归属正确", async () => {
  const user = buyers[0];
  await write(pool, "UPDATE lm_users SET member_tier = 'BRONZE', total_spent_cents = 49000 WHERE id = ?", [user.id]);
  const cart = await addCart(user, regularSku, 1);
  const { data: order } = await checkout(user, cart.id);
  const orderPath = `/orders/${order.orderNo}`;
  const { data: detail } = await request(orderPath, { cookie: user.cookie });
  const reviewPath = `${orderPath}/items/${detail.items[0].id}/review`;
  const review = { rating: 5, content: "评价验收", isAnonymous: true };
  await request(reviewPath, { method: "POST", cookie: user.cookie, body: review, expect: 400 });
  await request(reviewPath, { method: "POST", cookie: buyers[1].cookie, body: review, expect: 404 });
  await Promise.all([1, 2].map(() => request(orderPath + "/pay", { method: "POST", cookie: user.cookie })));
  const shipment = { carrier: "演示物流", trackingNo: "TEST-" + key };
  await request("/admin" + orderPath + "/ship", { method: "POST", cookie: staff.cookie, body: shipment });
  await request("/admin" + orderPath + "/ship", { method: "POST", cookie: staff.cookie, body: shipment });
  await Promise.all([1, 2].map(() => request(orderPath + "/confirm-delivery", { method: "POST", cookie: user.cookie })));
  const { data: final } = await request(orderPath, { cookie: user.cookie });
  assert.equal(final.status, "COMPLETED");
  assert.deepEqual(final.emails.map(({ type, status }) => [type, status]), [
    ["PAYMENT_RECEIPT", "MOCKED"], ["SHIPMENT_CONFIRM", "MOCKED"], ["DELIVERY_CONFIRM", "MOCKED"],
  ]);
  const { data: message } = await request(orderPath + "/emails/SHIPMENT_CONFIRM", { cookie: user.cookie });
  assert.ok(message.html.includes(shipment.trackingNo));
  assert.ok(message.html.includes(address.detail));
  const { data: profile } = await request("/auth/me", { cookie: user.cookie });
  assert.deepEqual([profile.memberTier, profile.totalSpentCents], ["SILVER", 81900]);

  const favoritePath = `/favorites/${productId}`;
  await request(favoritePath, { method: "POST", cookie: user.cookie, expect: 204 });
  await request(favoritePath, { method: "POST", cookie: user.cookie, expect: 204 });
  const { data: favorites } = await request("/favorites", { cookie: user.cookie });
  assert.equal(favorites.length, 1);
  await request(favoritePath, { method: "DELETE", cookie: user.cookie, expect: 204 });

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvgoAAAAASUVORK5CYII=", "base64");
  const invalid = await upload(user.cookie, new Blob(["文字样本"], { type: "text/plain" }), "sample.txt", 400);
  assert.equal(invalid.code, "UNSUPPORTED_IMAGE");
  const { url: image } = await upload(user.cookie, new Blob([png], { type: "image/png" }), "review.png");
  const imageResponse = await fetch(new URL(image, base));
  assert.equal(imageResponse.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), png);
  const { url: otherImage } = await upload(buyers[1].cookie, new Blob([png], { type: "image/png" }), "other.png");
  await request(reviewPath, { method: "POST", cookie: user.cookie, body: { ...review, images: [otherImage] }, expect: 400 });
  const { data: saved } = await request(reviewPath, { method: "POST", cookie: user.cookie, body: { ...review, images: [image] }, expect: 201 });
  await request(reviewPath, { method: "POST", cookie: user.cookie, body: review, expect: 409 });
  const publicPath = `/catalog/products/${productId}/reviews`;
  const { data: published } = await request(publicPath, { cookie: user.cookie });
  assert.equal(published.total, 1);
  assert.equal(published.items[0].nickname, "匿名顾客");
  assert.deepEqual(published.items[0].images, [image]);
  await request(`/admin/reviews/${saved.id}`, { method: "PATCH", cookie: staff.cookie, body: { isVisible: false, reply: "商家回复" } });
  assert.equal((await request(publicPath, { cookie: user.cookie })).data.total, 0);
  const [hidden] = await rows(pool, "SELECT review_count AS count, avg_rating AS rating FROM lm_products WHERE id = ?", [productId]);
  assert.deepEqual([hidden.count, Number(hidden.rating)], [0, 0]);
  await request(`/admin/reviews/${saved.id}`, { method: "PATCH", cookie: staff.cookie, body: { isVisible: true } });
  assert.equal((await request(publicPath, { cookie: user.cookie })).data.items[0].adminReply, "商家回复");
});

test("到期订单与付款并发时只回退一次库存和券", async () => {
  const user = buyers[0];
  const beforeStock = await stock(regularSku);
  const cart = await addCart(user, regularSku, 1);
  const { data: order } = await checkout(user, cart.id, { couponCode });
  assert.equal(await usedCoupons(), 1);
  await write(pool, "UPDATE lm_orders SET expires_at = NOW() - INTERVAL 1 SECOND WHERE id = ?", [order.id]);
  const [paid, expired] = await Promise.all([
    request(`/orders/${order.orderNo}/pay`, { method: "POST", cookie: user.cookie, expect: 409 }),
    expireOrder(order.id),
  ]);
  assert.equal(paid.status, 409);
  assert.equal(expired, true);
  assert.equal(await expireOrder(order.id), false);
  assert.equal(await stock(regularSku), beforeStock);
  assert.equal(await usedCoupons(), 0);
  const [logs] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_purchase_logs WHERE order_id = ? AND action_type = 'ORDER_EXPIRED'", [order.id]);
  assert.equal(logs.total, 1);
});

test("管理端商品建档、图片和多规格编辑保留订单快照", async () => {
  const { data: child } = await request("/admin/categories", { method: "POST", cookie: staff.cookie, expect: 201,
    body: { name: "测试子分类", slug: "nested-" + key, parentId: categoryId, sortOrder: 0, isActive: true } });
  nestedCategory = child.id;
  await request(`/admin/categories/${categoryId}`, { method: "PUT", cookie: staff.cookie, expect: 409,
    body: { name: "无效层级", slug: "fixture-" + key, parentId: nestedCategory, sortOrder: 0, isActive: true } });

  const image = new FormData();
  image.append("image", new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvgoAAAAASUVORK5CYII=", "base64")],
    { type: "image/png" }), "product.png");
  const upload = await fetch(base + "/admin/upload", { method: "POST", headers: { Cookie: staff.cookie }, body: image });
  const uploadedProduct = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(uploadedProduct));
  productImages.push(uploadedProduct.url.split("/").at(-1));
  assert.equal((await fetch(new URL(uploadedProduct.url, base))).headers.get("content-type"), "image/png");

  const sku = { skuCode: "NEW-1-" + key, specSummary: "灰", specs: { 颜色: "灰" }, priceCents: 12300,
    originalPriceCents: null, costCents: 9000, stock: 4, lowStockThreshold: 2, isActive: true };
  const input = { spuCode: "NEW-" + key, categoryId: nestedCategory, title: "管理端测试商品", subtitle: null,
    brand: "落木", description: "测试描述", status: "ON_SALE", coverUrl: uploadedProduct.url, gallery: [uploadedProduct.url],
    skus: [sku, { ...sku, skuCode: "NEW-2-" + key, specSummary: "白", specs: { 颜色: "白" } }] };
  const { data: added } = await request("/admin/products", { method: "POST", cookie: staff.cookie, body: input, expect: 201 });
  const { data: listed } = await request(`/catalog/products/${added.id}`, { cookie: buyers[0].cookie });
  assert.equal(listed.coverUrl, uploadedProduct.url);
  assert.deepEqual(listed.gallery, [uploadedProduct.url]);
  assert.equal(listed.skus.length, 2);
  const buyer = buyers[0];
  const cart = await addCart(buyer, added.skus[0].id, 1);
  const { data: order } = await checkout(buyer, cart.id);
  await request(`/admin/products/${added.id}/skus/${added.skus[0].id}/stock`, { method: "PATCH", cookie: staff.cookie,
    body: { expectedStock: 4, stock: 9 }, expect: 409 });
  await request(`/admin/products/${added.id}`, { method: "PUT", cookie: staff.cookie, body: {
    ...input, title: "更新后名称", skus: added.skus.map((row) => ({ ...row, isActive: Boolean(row.isActive), expectedStock: 4, priceCents: 13000 })),
  } });
  assert.equal(await stock(added.skus[0].id), 3);
  await request(`/admin/products/${added.id}/status`, { method: "PATCH", cookie: staff.cookie, body: { status: "OFF_SHELF" }, expect: 204 });
  await request(`/catalog/products/${added.id}`, { cookie: buyer.cookie, expect: 404 });
  await request(`/admin/products/${added.id}`, { method: "DELETE", cookie: staff.cookie, expect: 204 });
  const { data: detail } = await request(`/orders/${order.orderNo}`, { cookie: buyer.cookie });
  assert.deepEqual([detail.items[0].title, detail.items[0].unitPriceCents], ["管理端测试商品", 12300]);
});

test("按日报表、品类与订单实付对账，CSV 下载保留表头和 BOM", async () => {
  const shopDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format();
  const filter = `?from=${shopDay}&to=${shopDay}`;
  const { data: report } = await request("/admin/analytics" + filter, { cookie: staff.cookie });
  const [paid] = await rows(pool, `SELECT COALESCE(SUM(payable_amount_cents), 0) AS total FROM lm_orders
    WHERE status IN ('PAID', 'SHIPPED', 'COMPLETED') AND DATE(DATE_ADD(paid_at, INTERVAL 8 HOUR)) = ?`, [shopDay]);
  assert.ok(Number(paid.total) > 0);
  assert.equal(report.daily.length, 1);
  assert.equal(report.overview.gmvCents, Number(paid.total));
  assert.equal(report.daily[0].gmvCents, Number(paid.total));
  assert.equal(report.categories.reduce((sum, item) => sum + item.gmvCents, 0), Number(paid.total));
  assert.ok(report.products.some((item) => item.productId === productId && item.grossProfitCents > 0));
  for (const [path, header] of [["/admin/analytics/export.csv" + filter, "成交"], ["/admin/orders/export.csv" + filter, "订单编号"],
    ["/admin/logs/purchase/export.csv" + filter, "金额"]]) {
    const response = await fetch(base + path, { headers: { Cookie: staff.cookie } });
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200);
    assert.equal(bytes.subarray(0, 3).toString("hex"), "efbbbf");
    if (header === "成交") assert.ok(bytes.includes(Buffer.from("实付金额")));
    else assert.ok(bytes.includes(Buffer.from(header)));
  }
});

test("P1-1 回归：后台订单发货与商品编辑严格绑定当前记录", async () => {
  const buyer = buyers[2];
  const cartA = await addCart(buyer, regularSku, 1);
  const { data: orderA } = await checkout(buyer, cartA.id);
  const cartB = await addCart(buyer, regularSku, 1);
  const { data: orderB } = await checkout(buyer, cartB.id);
  await request(`/orders/${orderA.orderNo}/pay`, { method: "POST", cookie: buyer.cookie });
  await request(`/orders/${orderB.orderNo}/pay`, { method: "POST", cookie: buyer.cookie });

  // 仅对 B 发货，A 仍保持 PAID 且物流信息为空
  await request(`/admin/orders/${orderB.orderNo}/ship`, {
    method: "POST",
    cookie: staff.cookie,
    body: { carrier: "顺丰速运", trackingNo: "SF-" + key },
  });
  const { data: detailA } = await request(`/admin/orders/${orderA.orderNo}`, { cookie: staff.cookie });
  const { data: detailB } = await request(`/admin/orders/${orderB.orderNo}`, { cookie: staff.cookie });
  assert.equal(detailA.status, "PAID");
  assert.equal(detailA.trackingNo, null);
  assert.equal(detailB.status, "SHIPPED");
  assert.equal(detailB.trackingNo, "SF-" + key);

  // 商品 B 更新不串改 A，且跨商品 SKU 提交被拒绝
  const { data: prodA } = await request(`/admin/products/${productId}`, { cookie: staff.cookie });
  const { data: prodB } = await request(`/admin/products/${lowProductId}`, { cookie: staff.cookie });
  await request(`/admin/products/${lowProductId}`, {
    method: "PUT",
    cookie: staff.cookie,
    expect: 400,
    body: {
      spuCode: prodB.spuCode,
      categoryId: prodB.categoryId,
      title: prodB.title,
      subtitle: prodB.subtitle,
      brand: prodB.brand,
      description: prodB.description,
      status: prodB.status,
      coverUrl: prodB.coverUrl,
      gallery: prodB.gallery ?? [],
      skus: prodA.skus.map((sku) => ({
        ...sku,
        isActive: Boolean(sku.isActive),
        expectedStock: sku.stock,
      })),
    },
  });
  const { data: prodAAfter } = await request(`/admin/products/${productId}`, { cookie: staff.cookie });
  assert.equal(prodAAfter.title, prodA.title);
});

test("P1-2 回归：新增非默认地址 B 后试算与下单快照严格使用 B", async () => {
  const buyer = buyers[2];
  const addrB = await addAddress(buyer, {
    recipientName: "收货人B",
    phone: "13900001111",
    province: "浙江省",
    city: "杭州市",
    district: "西湖区",
    detail: "新地址B 88号",
    isDefault: false,
  });
  assert.equal(addrB.isDefault, 0);

  const cart = await addCart(buyer, regularSku, 1);
  const { data: preview } = await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: { addressId: addrB.id, cartItemIds: [cart.id] },
  });
  assert.equal(preview.address.recipientName, "收货人B");
  assert.equal(preview.address.detail, "新地址B 88号");

  const { data: order } = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 201,
    body: { addressId: addrB.id, cartItemIds: [cart.id] },
  });
  const { data: orderDetail } = await request(`/orders/${order.orderNo}`, { cookie: buyer.cookie });
  assert.equal(orderDetail.address.recipientName, "收货人B");
  assert.equal(orderDetail.address.detail, "新地址B 88号");

  // 缺失/越权地址不回退到默认地址 A
  await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 404,
    body: { addressId: 99999999, cartItemIds: [cart.id] },
  });
});

test("P1-3 回归：「立即购买」仅下单所选 SKU 与件数且完全保留购物袋原状态", async () => {
  const buyer = buyers[3];
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const secondSku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '白'), '白', 15900, 8000, 10)`, [productId, "FIX-B-" + key])).insertId;

  // 购物袋已有 SKU A 两件（未勾选），另有 SKU B 一件（已勾选）
  const cartA = await addCart(buyer, regularSku, 2);
  await request(`/cart/items/${cartA.id}`, { method: "PATCH", cookie: buyer.cookie, body: { selected: false } });
  const cartB = await addCart(buyer, secondSku, 1);

  const stockBefore = await stock(regularSku);

  // 立即购买 SKU A 1 件并叠加优惠券试算
  const { data: preview } = await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: regularSku, quantity: 1, couponCode: directCouponCode },
  });
  assert.equal(preview.items.length, 1);
  assert.equal(preview.items[0].skuId, regularSku);
  assert.equal(preview.items[0].quantity, 1);
  assert.equal(preview.subtotalCents, 32900);
  assert.equal(preview.payableAmountCents, 30900);

  // 禁止混传 cartItemIds 与 skuId
  await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 400,
    body: { addressId: buyer.addressId, cartItemIds: [cartB.id], skuId: regularSku, quantity: 1 },
  });

  // 库存不足失败时不改动库存和购物袋
  await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 409,
    body: { addressId: buyer.addressId, skuId: regularSku, quantity: stockBefore + 1 },
  });
  assert.equal(await stock(regularSku), stockBefore);

  // 立即购买下单（故意传入伪造价格校验后端重算）
  const { data: order } = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 201,
    body: {
      addressId: buyer.addressId,
      skuId: regularSku,
      quantity: 1,
      couponCode: directCouponCode,
      payableAmountCents: 1,
    },
  });
  assert.equal(order.payableAmountCents, 30900);
  assert.equal(await stock(regularSku), stockBefore - 1);

  const { data: orderDetail } = await request(`/orders/${order.orderNo}`, { cookie: buyer.cookie });
  assert.equal(orderDetail.items.length, 1);
  assert.equal(orderDetail.items[0].skuId, regularSku);
  assert.equal(orderDetail.items[0].quantity, 1);
  assert.equal(orderDetail.items[0].subtotalCents, 32900);

  // 验证购物袋原记录（A=2未勾选，B=1已勾选）纹丝不动
  const { data: cartAfter } = await request("/cart", { cookie: buyer.cookie });
  assert.equal(cartAfter.items.length, 2);
  const rowA = cartAfter.items.find((item) => item.skuId === regularSku);
  const rowB = cartAfter.items.find((item) => item.skuId === secondSku);
  assert.equal(rowA.quantity, 2);
  assert.equal(rowA.selected, false);
  assert.equal(rowB.quantity, 1);
  assert.equal(rowB.selected, true);

  // 当 A 在购物袋已勾选时再测一次立即购买 1 件
  await request(`/cart/items/${cartA.id}`, { method: "PATCH", cookie: buyer.cookie, body: { selected: true } });
  const { data: order2 } = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 201,
    body: { addressId: buyer.addressId, skuId: regularSku, quantity: 1 },
  });
  const { data: detail2 } = await request(`/orders/${order2.orderNo}`, { cookie: buyer.cookie });
  assert.equal(detail2.items[0].quantity, 1);
  // 取消立即购买订单不改动购物袋记录
  await request(`/orders/${order2.orderNo}/cancel`, { method: "POST", cookie: buyer.cookie });
  const { data: cartFinal } = await request("/cart", { cookie: buyer.cookie });
  const rowAFinal = cartFinal.items.find((item) => item.skuId === regularSku);
  assert.equal(rowAFinal.quantity, 2);
  assert.equal(rowAFinal.selected, true);

  // 购物袋为空/不含目标 SKU 时立即购买依然正常下单且购物袋保持为空
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const { data: order3 } = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 201,
    body: { addressId: buyer.addressId, skuId: secondSku, quantity: 1 },
  });
  const { data: detail3 } = await request(`/orders/${order3.orderNo}`, { cookie: buyer.cookie });
  assert.equal(detail3.items[0].skuId, secondSku);
  assert.equal(detail3.items[0].quantity, 1);
  assert.equal((await request("/cart", { cookie: buyer.cookie })).data.items.length, 0);
});

test("P2 回归：首页摘要不计详情浏览、可购起价与价格筛选及后台低库存筛选一致", async () => {
  const buyer = buyers[4];
  const created = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '可购起价测试', 'ON_SALE')`, [categoryId, "FIX-PRICE-" + key, "起价样本 " + key]);
  const testPid = created.insertId;
  const zeroSku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock, low_stock_threshold)
    VALUES (?, ?, JSON_OBJECT('规格', '99元无货'), '99元无货', 9900, 5000, 0, 2)`, [testPid, "FIX-P0-" + key])).insertId;
  const availSku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock, low_stock_threshold)
    VALUES (?, ?, JSON_OBJECT('规格', '199元有货'), '199元有货', 19900, 9000, 5, 8)`, [testPid, "FIX-P1-" + key])).insertId;

  const [beforeViews] = await rows(pool, "SELECT view_count AS views FROM lm_products WHERE id = ?", [testPid]);
  assert.equal(beforeViews.views, 0);

  // 调用列表摘要不增加 PRODUCT_DETAIL 与 view_count，且返回唯一可购规格与 199 起价
  const { data: summaryRes } = await request(`/catalog/products?keyword=${encodeURIComponent("起价样本 " + key)}`, { cookie: buyer.cookie });
  assert.equal(summaryRes.items.length, 1);
  const summary = summaryRes.items[0];
  assert.equal(summary.minPriceCents, 19900);
  assert.equal(summary.maxPriceCents, 19900);
  assert.equal(summary.inStockSkuCount, 1);
  assert.deepEqual(summary.quickBuySku, { id: availSku, specSummary: "199元有货", priceCents: 19900, stock: 5 });

  const [afterListViews] = await rows(pool, "SELECT view_count AS views FROM lm_products WHERE id = ?", [testPid]);
  assert.equal(afterListViews.views, 0);
  const [detailLogsBefore] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_browse_logs WHERE product_id = ? AND action_type = 'PRODUCT_DETAIL'", [testPid]);
  assert.equal(detailLogsBefore.total, 0);

  // maxPriceCents=15000 不应命中仅 ¥199 有货的商品；minPriceCents=15000 应命中
  const { data: under150 } = await request(`/catalog/products?keyword=${encodeURIComponent("起价样本 " + key)}&maxPriceCents=15000`, { cookie: buyer.cookie });
  assert.equal(under150.items.length, 0);
  const { data: over150 } = await request(`/catalog/products?keyword=${encodeURIComponent("起价样本 " + key)}&minPriceCents=15000`, { cookie: buyer.cookie });
  assert.equal(over150.items.length, 1);

  // 后台低库存筛选应命中该商品（5 <= 阈值 8）
  const { data: lowList } = await request(`/admin/products?lowStock=1&keyword=${encodeURIComponent("起价样本 " + key)}`, { cookie: staff.cookie });
  assert.equal(lowList.items.length, 1);
  assert.ok(Number(lowList.items[0].lowStockSkuCount) >= 1);

  // 真正打开详情才记录 PRODUCT_DETAIL 与 view_count
  await request(`/catalog/products/${testPid}`, { cookie: buyer.cookie });
  const [afterDetailViews] = await rows(pool, "SELECT view_count AS views FROM lm_products WHERE id = ?", [testPid]);
  assert.equal(afterDetailViews.views, 1);
  const [detailLogsAfter] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_browse_logs WHERE product_id = ? AND action_type = 'PRODUCT_DETAIL'", [testPid]);
  assert.equal(detailLogsAfter.total, 1);

  // 全部售罄时 totalStock=0 且 quickBuySku=null
  await write(pool, "UPDATE lm_product_skus SET stock = 0 WHERE id IN (?, ?)", [zeroSku, availSku]);
  const { data: soldOutRes } = await request(`/catalog/products?keyword=${encodeURIComponent("起价样本 " + key)}`, { cookie: buyer.cookie });
  assert.equal(soldOutRes.items[0].totalStock, 0);
  assert.equal(soldOutRes.items[0].inStockSkuCount, 0);
  assert.equal(soldOutRes.items[0].quickBuySku, null);

  // 书桌专题筛选返回真实专题商品
  const { data: deskRes } = await request("/catalog/products?topic=desk");
  assert.ok(deskRes.items.length > 0);
  assert.ok(deskRes.items.every((item) => ["LM-SPU-01", "LM-SPU-02", "LM-SPU-03", "LM-SPU-06"].includes(item.spuCode)));
});

test("顾客时间线可查，禁用后立刻清除会话，关联优惠券保留历史", async () => {
  const customer = buyers[0];
  const { data: detail } = await request(`/admin/customers/${customer.id}`, { cookie: staff.cookie });
  assert.ok(detail.activity.some((entry) => entry.kind === "browse"));
  assert.ok(detail.activity.some((entry) => entry.kind === "purchase"));
  await request(`/admin/customers/${staff.id}/status`, { method: "PATCH", body: { status: "DISABLED" }, cookie: staff.cookie, expect: 404 });
  await request(`/admin/customers/${customer.id}/status`, { method: "PATCH", body: { status: "DISABLED" }, cookie: staff.cookie, expect: 204 });
  await request("/auth/me", { cookie: customer.cookie, expect: 401 });
  const [sessionCount] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_user_sessions WHERE user_id = ?", [customer.id]);
  assert.equal(sessionCount.total, 0);
  await request("/auth/login", { method: "POST", body: { email: customer.email, password }, expect: 401 });
  await request(`/admin/customers/${customer.id}/status`, { method: "PATCH", body: { status: "ACTIVE" }, cookie: staff.cookie, expect: 204 });
  const { data: coupons } = await request("/admin/coupons", { cookie: staff.cookie });
  const coupon = coupons.find((item) => item.code === couponCode);
  const { data: removal } = await request(`/admin/coupons/${coupon.id}`, { method: "DELETE", cookie: staff.cookie });
  assert.equal(removal.disposition, "disabled");
  const [retained] = await rows(pool, "SELECT is_active AS active FROM lm_coupons WHERE id = ?", [coupon.id]);
  assert.equal(retained.active, 0);
});


test("P1-4 同一次立即购买重复提交返回原订单，库存、券与事件只处理一次", async () => {
  const buyer = buyers[5];
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '幂等立即购买样本', 'ON_SALE')`, [categoryId, "FIX-IDEMA-" + key, "幂等立即购买A " + key]);
  const productIdA = fixture.insertId;
  const skuA = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '灰'), '灰', 10000, 5000, 1)`, [productIdA, "FIX-IDEMA-S-" + key])).insertId;

  // 立即购买必须完全不触碰购物袋：保留一条原记录用于前后比对。
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const cartRow = await addCart(buyer, regularSku, 2);
  const [cartBefore] = await rows(pool, "SELECT quantity, selected FROM lm_cart_items WHERE id = ?", [cartRow.id]);
  assert.deepEqual([cartBefore.quantity, cartBefore.selected], [2, 1]);

  const submissionKey = "idem-direct-" + key;
  const body = {
    addressId: buyer.addressId,
    skuId: skuA,
    quantity: 1,
    couponCode: submissionCouponCode,
    submissionKey,
  };
  const first = await request("/orders", { method: "POST", cookie: buyer.cookie, body, expect: 201 });
  assert.equal(first.data.payableAmountCents, 9000);
  assert.equal(await stock(skuA), 0);
  const [couponAfterFirst] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [submissionCouponCode]);
  assert.equal(couponAfterFirst.used, 1);

  // 原订单已经耗尽最后一件库存和最后一张券；重发仍必须先找回原订单，不能再走校验或扣减。
  const replay = await request("/orders", { method: "POST", cookie: buyer.cookie, body, expect: 200 });
  assert.equal(replay.data.orderNo, first.data.orderNo);
  assert.equal(replay.data.idempotentReplay, true);
  assert.equal(replay.data.status, "PENDING_PAYMENT");
  assert.equal(await stock(skuA), 0);
  const [couponAfterReplay] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [submissionCouponCode]);
  assert.equal(couponAfterReplay.used, 1);
  const [submissions] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?", [buyer.id, submissionKey]);
  assert.equal(submissions.total, 1);
  const [orders] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_orders WHERE id = ?", [first.data.id]);
  assert.equal(orders.total, 1);
  const [items] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_items WHERE order_id = ?", [first.data.id]);
  assert.equal(items.total, 1);
  const [events] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_events WHERE order_id = ?", [first.data.id]);
  assert.equal(events.total, 1);
  const [cartAfter] = await rows(pool, "SELECT quantity, selected FROM lm_cart_items WHERE id = ?", [cartRow.id]);
  assert.deepEqual([cartAfter.quantity, cartAfter.selected], [2, 1]);

  // 原订单取消后，恢复仍返回该订单的当前状态，而不是重新下单。
  await request(`/orders/${first.data.orderNo}/cancel`, { method: "POST", cookie: buyer.cookie });
  const cancelledReplay = await request("/orders", { method: "POST", cookie: buyer.cookie, body, expect: 200 });
  assert.equal(cancelledReplay.data.orderNo, first.data.orderNo);
  assert.equal(cancelledReplay.data.status, "CANCELLED");
  assert.equal(await stock(skuA), 1);
  const [couponAfterCancel] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [submissionCouponCode]);
  assert.equal(couponAfterCancel.used, 0);
  const [ordersAfterCancel] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_orders WHERE user_id = ? AND id = ?", [buyer.id, first.data.id]);
  assert.equal(ordersAfterCancel.total, 1);
  const [eventsAfterCancel] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_events WHERE order_id = ?", [first.data.id]);
  assert.equal(eventsAfterCancel.total, 2);
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
});

test("P1-5 并发同标识只落一笔订单，改参数冲突，新标识与新用户互不影响", async () => {
  const buyer = buyers[6];
  const other = buyers[5];
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '幂等并发样本', 'ON_SALE')`, [categoryId, "FIX-IDEMB-" + key, "幂等并发B " + key]);
  const productIdB = fixture.insertId;
  const skuB = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '白'), '白', 5000, 2500, 5)`, [productIdB, "FIX-IDEMB-S-" + key])).insertId;

  const submissionKey = "idem-concurrent-" + key;
  const body = { addressId: buyer.addressId, skuId: skuB, quantity: 1, submissionKey };
  const [left, right] = await Promise.all(Array.from({ length: 2 }, () =>
    request("/orders", { method: "POST", cookie: buyer.cookie, body, expect: null })));
  assert.deepEqual([left.status, right.status].sort(), [200, 201]);
  assert.equal(left.data.orderNo, right.data.orderNo);
  assert.equal(await stock(skuB), 4);
  const [submissions] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?", [buyer.id, submissionKey]);
  assert.equal(submissions.total, 1);

  // 同一标识改件数、地址、购买方式都必须是清晰冲突，且不产生新订单。
  const quantityConflict = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 409,
    body: { ...body, quantity: 2 } });
  assert.equal(quantityConflict.data.code, "SUBMISSION_CONFLICT");
  assert.match(quantityConflict.data.error, /内容不同/);
  const secondAddress = await addAddress(buyer, {
    ...address, recipientName: "另一个地址", detail: "冲突地址 2 号", isDefault: false,
  });
  const addressConflict = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 409,
    body: { ...body, addressId: secondAddress.id } });
  assert.equal(addressConflict.data.code, "SUBMISSION_CONFLICT");
  const cart = await addCart(buyer, skuB, 1);
  const modeConflict = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 409,
    body: { addressId: buyer.addressId, cartItemIds: [cart.id], submissionKey } });
  assert.equal(modeConflict.data.code, "SUBMISSION_CONFLICT");
  assert.equal(await stock(skuB), 4);

  // 新标识再次购买相同 SKU 可以正常创建另一笔订单。
  const fresh = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 201,
    body: { ...body, submissionKey: "idem-fresh-" + key } });
  assert.notEqual(fresh.data.orderNo, left.data.orderNo);
  assert.equal(await stock(skuB), 3);

  // 另一用户复用相同标识字符串时相互隔离，仍可创建自己的订单。
  const otherOrder = await request("/orders", { method: "POST", cookie: other.cookie, expect: 201,
    body: { addressId: other.addressId, skuId: skuB, quantity: 1, submissionKey } });
  assert.notEqual(otherOrder.data.orderNo, left.data.orderNo);
  assert.equal(await stock(skuB), 2);
  const [otherSubmission] = await rows(pool, "SELECT order_id AS orderId FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?", [other.id, submissionKey]);
  assert.equal(otherSubmission.orderId, otherOrder.data.id);
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
});

test("P1-6 首次事务失败后重试成功，购物袋结算重放不重复扣减", async () => {
  const buyer = buyers[5];
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '幂等重试样本', 'ON_SALE')`, [categoryId, "FIX-IDEMC-" + key, "幂等重试C " + key]);
  const productIdC = fixture.insertId;
  const skuC = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '黑'), '黑', 7000, 3500, 0)`, [productIdC, "FIX-IDEMC-S-" + key])).insertId;
  const retryKey = "idem-retry-" + key;
  const retryBody = { addressId: buyer.addressId, skuId: skuC, quantity: 1, submissionKey: retryKey };

  const failed = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 409, body: retryBody });
  assert.equal(failed.data.code, "STOCK_INSUFFICIENT");
  const [failedSubmissions] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?", [buyer.id, retryKey]);
  assert.equal(failedSubmissions.total, 0);
  const [failedOrders] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_orders WHERE user_id = ? AND id IN (SELECT order_id FROM lm_order_items WHERE sku_id = ?)", [buyer.id, skuC]);
  assert.equal(failedOrders.total, 0);

  await write(pool, "UPDATE lm_product_skus SET stock = 1 WHERE id = ?", [skuC]);
  const created = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 201, body: retryBody });
  const replayed = await request("/orders", { method: "POST", cookie: buyer.cookie, expect: 200, body: retryBody });
  assert.equal(replayed.data.orderNo, created.data.orderNo);
  assert.equal(await stock(skuC), 0);

  // 购物袋结算：首单同时删除购物袋条目并耗尽库存，重放仍返回原订单而不是 CART_CHANGED。
  const cartBuyer = buyers[6];
  await request("/cart", { method: "DELETE", cookie: cartBuyer.cookie, expect: 204 });
  const cartSku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '蓝'), '蓝', 6000, 3000, 2)`, [productIdC, "FIX-IDEMC-CART-" + key])).insertId;
  const cartItem = await addCart(cartBuyer, cartSku, 2);
  const cartKey = "idem-cart-" + key;
  const cartBody = { addressId: cartBuyer.addressId, cartItemIds: [cartItem.id], submissionKey: cartKey };
  const cartOrder = await request("/orders", { method: "POST", cookie: cartBuyer.cookie, expect: 201, body: cartBody });
  assert.equal(await stock(cartSku), 0);
  const cartReplay = await request("/orders", { method: "POST", cookie: cartBuyer.cookie, expect: 200, body: cartBody });
  assert.equal(cartReplay.data.orderNo, cartOrder.data.orderNo);
  assert.equal(await stock(cartSku), 0);
  const [cartRemaining] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_cart_items WHERE user_id = ? AND sku_id = ?", [cartBuyer.id, cartSku]);
  assert.equal(cartRemaining.total, 0);
  const [cartOrders] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_orders WHERE id = ?", [cartOrder.data.id]);
  assert.equal(cartOrders.total, 1);
  const [cartItems] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_items WHERE order_id = ?", [cartOrder.data.id]);
  assert.equal(cartItems.total, 1);
});

test("R4-1 只读状态查询按账户隔离，未知标识同形，重复查询不改业务数据", async () => {
  const buyer = buyers[4];
  const other = buyers[1];
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '只读查询样本', 'ON_SALE')`, [categoryId, "FIX-LOOK-" + key, "只读查询商品 " + key]);
  const sku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '米白'), '米白', 12000, 6000, 3)`, [fixture.insertId, "FIX-LOOK-S-" + key])).insertId;
  const cart = await addCart(buyer, sku, 1, 201);
  await request(`/cart/items/${cart.id}`, { method: "PATCH", cookie: buyer.cookie, body: { selected: false } });
  const submissionKey = "lookup-" + key;

  const unknown = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.deepEqual(unknown.data, { found: false });

  const { data: preview } = await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 2, couponCode: lookupCouponCode },
  });
  assert.match(preview.quoteToken, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const { data: created } = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 201,
    body: {
      addressId: buyer.addressId,
      skuId: sku,
      quantity: 2,
      couponCode: lookupCouponCode,
      submissionKey,
      quoteToken: preview.quoteToken,
    },
  });
  assert.equal(created.payableAmountCents, 23000);

  const businessCounts = async () => {
    // 只统计本次订单；同一测试账户可能在此前的并发库存测试中还持有其他订单。
    const [orders] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_orders WHERE id = ?", [created.id]);
    const [items] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_items WHERE order_id = ?", [created.id]);
    const [events] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_events WHERE order_id = ?", [created.id]);
    const [submissions] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?", [buyer.id, submissionKey]);
    const [coupon] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [lookupCouponCode]);
    const [cartRows] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_cart_items WHERE user_id = ?", [buyer.id]);
    return {
      orders: orders.total,
      items: items.total,
      events: events.total,
      submissions: submissions.total,
      stock: await stock(sku),
      couponUsed: coupon.used,
      cartRows: cartRows.total,
    };
  };

  const before = await businessCounts();
  assert.deepEqual(before, { orders: 1, items: 1, events: 1, submissions: 1, stock: 1, couponUsed: 1, cartRows: 1 });

  const found = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(found.data.found, true);
  assert.equal(found.data.orderNo, created.orderNo);
  assert.equal(found.data.status, "PENDING_PAYMENT");
  assert.ok(found.data.expiresAt);
  assert.ok(found.data.createdAt);

  // 另一个账户使用同一标识、查询未知标识都得到完全相同的无记录形状。
  const foreign = await request(`/orders/submissions/${submissionKey}`, { cookie: other.cookie });
  assert.deepEqual(foreign.data, { found: false });
  const otherUnknown = await request(`/orders/submissions/${"unknown-" + key}`, { cookie: other.cookie });
  assert.deepEqual(foreign.data, otherUnknown.data);

  // 对已提交标识反复查询不改变订单、明细、事件、提交记录、库存、券或购物袋。
  for (let index = 0; index < 3; index++) {
    const repeated = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
    assert.equal(repeated.data.orderNo, created.orderNo);
  }
  assert.deepEqual(await businessCounts(), before);

  // 已支付订单的查询返回当前 PAID 状态，而不是无记录或原始下单状态。
  await request(`/orders/${created.orderNo}/pay`, { method: "POST", cookie: buyer.cookie });
  const paidLookup = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(paidLookup.data.found, true);
  assert.equal(paidLookup.data.orderNo, created.orderNo);
  assert.equal(paidLookup.data.status, "PAID");
  assert.deepEqual(await businessCounts(), { orders: 1, items: 1, events: 2, submissions: 1, stock: 1, couponUsed: 1, cartRows: 1 });

  // 另建一笔订单后取消，查询返回 CANCELLED，验证已取消状态同样可恢复。
  const cancelKey = "lookup-cancel-" + key;
  const { data: cancelPreview } = await request("/orders/preview", {
    method: "POST", cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1 },
  });
  const { data: cancelOrder } = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1, submissionKey: cancelKey, quoteToken: cancelPreview.quoteToken },
  });
  await request(`/orders/${cancelOrder.orderNo}/cancel`, { method: "POST", cookie: buyer.cookie });
  const cancelled = await request(`/orders/submissions/${cancelKey}`, { cookie: buyer.cookie });
  assert.equal(cancelled.data.found, true);
  assert.equal(cancelled.data.orderNo, cancelOrder.orderNo);
  assert.equal(cancelled.data.status, "CANCELLED");
  const [allOrders] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_orders WHERE id IN (?, ?)", [created.id, cancelOrder.id]);
  const [allSubmissions] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_submissions WHERE user_id = ? AND submission_key IN (?, ?)",
    [buyer.id, submissionKey, cancelKey]);
  assert.deepEqual([allOrders.total, allSubmissions.total], [2, 2]);
  assert.equal(await stock(sku), 1);
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
});

test("R4-2 报价签名绑定件数、地址、价格与优惠，变化或过期时拒绝创建订单", async () => {
  const buyer = buyers[1];
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '报价绑定样本', 'ON_SALE')`, [categoryId, "FIX-QUOTE-" + key, "报价绑定商品 " + key]);
  const sku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '墨黑'), '墨黑', 15000, 7000, 10)`, [fixture.insertId, "FIX-QUOTE-S-" + key])).insertId;
  const cartItem = await addCart(buyer, sku, 1);
  const submissionKey = "quote-" + key;

  const preview = (extra = {}) => request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: {
      addressId: buyer.addressId,
      cartItemIds: [cartItem.id],
      couponCode: quoteCouponCode,
      ...extra,
    },
  });
  const place = (quoteToken, extra = {}) => request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 409,
    body: {
      addressId: buyer.addressId,
      cartItemIds: [cartItem.id],
      couponCode: quoteCouponCode,
      submissionKey,
      quoteToken,
      ...extra,
    },
  });
  const untouched = async () => {
    const [orders] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders o
      WHERE o.user_id = ? AND EXISTS (SELECT 1 FROM lm_order_items i WHERE i.order_id = o.id AND i.sku_id = ?)`,
    [buyer.id, sku]);
    const [coupon] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [quoteCouponCode]);
    const [cart] = await rows(pool, "SELECT quantity FROM lm_cart_items WHERE id = ?", [cartItem.id]);
    return { orders: orders.total, stock: await stock(sku), couponUsed: coupon.used, cartQuantity: cart.quantity };
  };

  // 1. 件数变化：报价时 1 件，购物袋被改成 3 件。
  const first = await preview();
  assert.equal(first.data.items[0].quantity, 1);
  await request(`/cart/items/${cartItem.id}`, { method: "PATCH", cookie: buyer.cookie, body: { quantity: 3 } });
  const quantityChanged = await place(first.data.quoteToken);
  assert.equal(quantityChanged.data.code, "QUOTE_CHANGED");
  assert.deepEqual(await untouched(), { orders: 0, stock: 10, couponUsed: 0, cartQuantity: 3 });

  // 2. 同一地址 ID 下的地址正文变化。
  const second = await preview();
  assert.equal(second.data.items[0].quantity, 3);
  const [originalAddress] = await rows(pool, "SELECT detail FROM lm_addresses WHERE id = ?", [buyer.addressId]);
  await write(pool, "UPDATE lm_addresses SET detail = ? WHERE id = ?", ["报价后地址正文已变化", buyer.addressId]);
  const addressChanged = await place(second.data.quoteToken);
  assert.equal(addressChanged.data.code, "QUOTE_CHANGED");
  await write(pool, "UPDATE lm_addresses SET detail = ? WHERE id = ?", [originalAddress.detail, buyer.addressId]);
  assert.deepEqual(await untouched(), { orders: 0, stock: 10, couponUsed: 0, cartQuantity: 3 });

  // 3. SKU 价格变化。
  const third = await preview();
  const [originalSku] = await rows(pool, "SELECT price_cents AS price FROM lm_product_skus WHERE id = ?", [sku]);
  await write(pool, "UPDATE lm_product_skus SET price_cents = price_cents + 100 WHERE id = ?", [sku]);
  const priceChanged = await place(third.data.quoteToken);
  assert.equal(priceChanged.data.code, "QUOTE_CHANGED");
  await write(pool, "UPDATE lm_product_skus SET price_cents = ? WHERE id = ?", [originalSku.price, sku]);
  assert.deepEqual(await untouched(), { orders: 0, stock: 10, couponUsed: 0, cartQuantity: 3 });

  // 4. 券名额在报价后被占满：返回明确不可用，而不是按旧报价创建。
  const quotaPreview = await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: { addressId: buyer.addressId, cartItemIds: [cartItem.id], couponCode: quoteQuotaCouponCode },
  });
  await write(pool, "UPDATE lm_coupons SET used_count = 1 WHERE code = ?", [quoteQuotaCouponCode]);
  const couponChanged = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 409,
    body: {
      addressId: buyer.addressId,
      cartItemIds: [cartItem.id],
      couponCode: quoteQuotaCouponCode,
      submissionKey,
      quoteToken: quotaPreview.data.quoteToken,
    },
  });
  assert.equal(couponChanged.data.code, "COUPON_UNAVAILABLE");
  await write(pool, "UPDATE lm_coupons SET used_count = 0 WHERE code = ?", [quoteQuotaCouponCode]);
  assert.deepEqual(await untouched(), { orders: 0, stock: 10, couponUsed: 0, cartQuantity: 3 });

  // 5. 报价过期。
  const expiring = await preview();
  const previousTtl = process.env.CHECKOUT_QUOTE_TTL_SECONDS;
  try {
    process.env.CHECKOUT_QUOTE_TTL_SECONDS = "1";
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const expired = await place(expiring.data.quoteToken);
    assert.equal(expired.data.code, "QUOTE_EXPIRED");
  } finally {
    if (previousTtl === undefined) delete process.env.CHECKOUT_QUOTE_TTL_SECONDS;
    else process.env.CHECKOUT_QUOTE_TTL_SECONDS = previousTtl;
  }
  assert.deepEqual(await untouched(), { orders: 0, stock: 10, couponUsed: 0, cartQuantity: 3 });

  // 重新试算的报价可以创建订单；购物袋、库存与券各处理一次。
  const finalPreview = await preview();
  const created = await request("/orders", {
    method: "POST",
    cookie: buyer.cookie,
    expect: 201,
    body: {
      addressId: buyer.addressId,
      cartItemIds: [cartItem.id],
      couponCode: quoteCouponCode,
      submissionKey,
      quoteToken: finalPreview.data.quoteToken,
    },
  });
  assert.equal(created.data.payableAmountCents, 44000);
  assert.equal(await stock(sku), 7);
  const [couponAfter] = await rows(pool, "SELECT used_count AS used FROM lm_coupons WHERE code = ?", [quoteCouponCode]);
  assert.equal(couponAfter.used, 1);
  const [cartAfter] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_cart_items WHERE id = ?", [cartItem.id]);
  assert.equal(cartAfter.total, 0);
  const [orderCount] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders o
      WHERE o.user_id = ? AND EXISTS (SELECT 1 FROM lm_order_items i WHERE i.order_id = o.id AND i.sku_id = ?)`,
  [buyer.id, sku]);
  assert.equal(orderCount.total, 1);
});

test("R4-3a 查询无记录后原 POST 先到：同标识后续确认返回冲突且只有一笔订单", async () => {
  const buyer = buyers[4];
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '晚到原请求样本', 'ON_SALE')`, [categoryId, "FIX-LATEA-" + key, "晚到原请求商品 " + key]);
  const sku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '灰'), '灰', 20000, 9000, 10)`, [fixture.insertId, "FIX-LATEA-S-" + key])).insertId;
  const submissionKey = "late-original-" + key;
  const preview = async (quantity) => (await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: sku, quantity },
  })).data;
  const orderBody = (quantity, quoteToken) => ({
    addressId: buyer.addressId, skuId: sku, quantity, submissionKey, quoteToken,
  });

  const originalQuote = await preview(1);
  const missing = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(missing.data.found, false);

  // 原 POST 先到。
  const original = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201,
    body: orderBody(1, originalQuote.quoteToken),
  });
  const foundAfterOriginal = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(foundAfterOriginal.data.orderNo, original.data.orderNo);
  assert.equal(foundAfterOriginal.data.status, "PENDING_PAYMENT");

  // 用户随后按新件数重新确认，仍使用同一标识：不自动换键，返回清楚冲突。
  const reconfirmedQuote = await preview(3);
  const conflict = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 409,
    body: orderBody(3, reconfirmedQuote.quoteToken),
  });
  assert.equal(conflict.data.code, "SUBMISSION_CONFLICT");
  const foundAgain = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(foundAgain.data.orderNo, original.data.orderNo);

  const [orders] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders
    WHERE user_id = ? AND id IN (SELECT order_id FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?)`,
  [buyer.id, buyer.id, submissionKey]);
  assert.equal(orders.total, 1);
  const [items] = await rows(pool, `SELECT SUM(quantity) AS quantity FROM lm_order_items WHERE order_id = ?`, [original.data.id]);
  assert.equal(Number(items.quantity), 1);
  assert.equal(await stock(sku), 9);
});

test("R4-3b 查询无记录后新确认先到：晚到的原 POST 返回冲突且只有一笔订单", async () => {
  const buyer = buyers[4];
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '晚到新确认样本', 'ON_SALE')`, [categoryId, "FIX-LATEB-" + key, "晚到新确认商品 " + key]);
  const sku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '白'), '白', 18000, 8000, 10)`, [fixture.insertId, "FIX-LATEB-S-" + key])).insertId;
  const submissionKey = "late-reconfirmed-" + key;
  const preview = async (quantity) => (await request("/orders/preview", {
    method: "POST",
    cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: sku, quantity },
  })).data;
  const orderBody = (quantity, quoteToken) => ({
    addressId: buyer.addressId, skuId: sku, quantity, submissionKey, quoteToken,
  });

  const originalQuote = await preview(1);
  const missing = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(missing.data.found, false);

  // 用户按当前最新件数重新确认，先于原 POST 到达。
  const reconfirmedQuote = await preview(3);
  const reconfirmed = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201,
    body: orderBody(3, reconfirmedQuote.quoteToken),
  });
  const found = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(found.data.orderNo, reconfirmed.data.orderNo);

  // 原 POST 晚到：命中同标识，明确冲突，不创建第二笔。
  const lateOriginal = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 409,
    body: orderBody(1, originalQuote.quoteToken),
  });
  assert.equal(lateOriginal.data.code, "SUBMISSION_CONFLICT");
  const foundAgain = await request(`/orders/submissions/${submissionKey}`, { cookie: buyer.cookie });
  assert.equal(foundAgain.data.orderNo, reconfirmed.data.orderNo);

  const [orders] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders
    WHERE user_id = ? AND id IN (SELECT order_id FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?)`,
  [buyer.id, buyer.id, submissionKey]);
  assert.equal(orders.total, 1);
  const [items] = await rows(pool, `SELECT SUM(quantity) AS quantity FROM lm_order_items WHERE order_id = ?`, [reconfirmed.data.id]);
  assert.equal(Number(items.quantity), 3);
  assert.equal(await stock(sku), 7);
});


test("R5-1 同地址 ID 正文变化使旧报价失效，订单快照与最新报价逐字段一致", async () => {
  const buyer = buyers[5];
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '第五轮地址报价样本', 'ON_SALE')`, [categoryId, "FIX-R5A-" + key, "地址报价商品 " + key]);
  const sku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '岩灰'), '岩灰', 12000, 5000, 10)`, [fixture.insertId, "FIX-R5A-S-" + key])).insertId;
  const item = await addCart(buyer, sku, 1);
  const submissionKey = "r5-address-" + key;
  const body = (quoteToken) => ({
    addressId: buyer.addressId, cartItemIds: [item.id], submissionKey, quoteToken,
  });
  const preview = () => request("/orders/preview", {
    method: "POST", cookie: buyer.cookie,
    body: { addressId: buyer.addressId, cartItemIds: [item.id] },
  });
  const [original] = await rows(pool, `SELECT recipient_name AS recipientName, phone, province, city, district, detail
    FROM lm_addresses WHERE id = ?`, [buyer.addressId]);
  const changes = {
    recipientName: "地址测试新收件人", phone: "13900000001", province: "浙江省",
    city: "杭州市", district: "西湖区", detail: "地址测试新正文 1808 室",
  };
  const untouched = async () => {
    const [orders] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders o
      WHERE o.user_id = ? AND EXISTS (SELECT 1 FROM lm_order_items i WHERE i.order_id = o.id AND i.sku_id = ?)`,
    [buyer.id, sku]);
    const [cart] = await rows(pool, "SELECT quantity FROM lm_cart_items WHERE id = ?", [item.id]);
    return { orders: orders.total, stock: await stock(sku), cartQuantity: cart.quantity };
  };

  // 报价发出后逐一修改同一地址 ID 的六个正文字段：全部必须拒绝，且业务数据不变。
  for (const [field, value] of Object.entries(changes)) {
    const quote = await preview();
    assert.equal(quote.data.address[field], original[field]);
    assert.match(quote.data.quoteToken, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.ok(Number.isFinite(Date.parse(quote.data.quoteExpiresAt)));
    const column = field.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
    await write(pool, `UPDATE lm_addresses SET ${column} = ? WHERE id = ?`, [value, buyer.addressId]);
    const rejected = await request("/orders", {
      method: "POST", cookie: buyer.cookie, expect: 409, body: body(quote.data.quoteToken),
    });
    assert.equal(rejected.data.code, "QUOTE_CHANGED");
    assert.deepEqual(await untouched(), { orders: 0, stock: 10, cartQuantity: 1 });
    await write(pool, `UPDATE lm_addresses SET ${column} = ? WHERE id = ?`, [original[field], buyer.addressId]);
  }

  // 最终一次正文修改后重新试算并明确提交：订单快照与报价逐字段一致。
  await write(pool, `UPDATE lm_addresses SET recipient_name = ?, phone = ?, province = ?, city = ?,
    district = ?, detail = ? WHERE id = ?`,
  [changes.recipientName, changes.phone, changes.province, changes.city, changes.district, changes.detail, buyer.addressId]);
  const finalQuote = await preview();
  assert.deepEqual(finalQuote.data.address, changes);
  const created = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201, body: body(finalQuote.data.quoteToken),
  });
  const [savedAddress] = await rows(pool, "SELECT address_snapshot_json AS address FROM lm_orders WHERE id = ?", [created.data.id]);
  const snapshot = typeof savedAddress.address === "string" ? JSON.parse(savedAddress.address) : savedAddress.address;
  assert.deepEqual(snapshot, finalQuote.data.address);
  const detail = await request(`/orders/${created.data.orderNo}`, { cookie: buyer.cookie });
  assert.deepEqual(detail.data.address, finalQuote.data.address);
  assert.equal(await stock(sku), 9);
  const [events] = await rows(pool, "SELECT COUNT(*) AS total FROM lm_order_events WHERE order_id = ?", [created.data.id]);
  assert.equal(events.total, 1);
});

test("R5-2 同 SKU 同价改规格/标题使旧报价失效，规格键顺序不影响，原单快照可重放", async () => {
  const buyer = buyers[5];
  await request("/cart", { method: "DELETE", cookie: buyer.cookie, expect: 204 });
  const fixture = await write(pool, `INSERT INTO lm_products (category_id, spu_code, title, brand, description, status)
    VALUES (?, ?, ?, '落木测试', '第五轮规格报价样本', 'ON_SALE')`, [categoryId, "FIX-R5S-" + key, "规格报价商品 " + key]);
  const sku = (await write(pool, `INSERT INTO lm_product_skus
    (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock)
    VALUES (?, ?, JSON_OBJECT('颜色', '岩灰', '材质', '铝合金'), '岩灰', 15000, 6000, 10)`,
  [fixture.insertId, "FIX-R5S-S-" + key])).insertId;
  const item = await addCart(buyer, sku, 1);
  const submissionKey = "r5-spec-" + key;
  const preview = () => request("/orders/preview", {
    method: "POST", cookie: buyer.cookie,
    body: { addressId: buyer.addressId, cartItemIds: [item.id] },
  });
  const place = (quoteToken, key = submissionKey) => request("/orders", {
    method: "POST", cookie: buyer.cookie,
    body: { addressId: buyer.addressId, cartItemIds: [item.id], submissionKey: key, quoteToken },
  });
  const untouched = async () => {
    const [orders] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders o
      WHERE o.user_id = ? AND EXISTS (SELECT 1 FROM lm_order_items i WHERE i.order_id = o.id AND i.sku_id = ?)`,
    [buyer.id, sku]);
    const [cart] = await rows(pool, "SELECT quantity FROM lm_cart_items WHERE id = ?", [item.id]);
    return { orders: orders.total, stock: await stock(sku), cartQuantity: cart.quantity };
  };

  const first = await preview();
  assert.deepEqual(first.data.items.map(({ title, specSummary }) => ({ title, specSummary })), [
    { title: "规格报价商品 " + key, specSummary: "岩灰" },
  ]);
  await write(pool, `UPDATE lm_product_skus SET spec_summary = ?, spec_json = ? WHERE id = ?`,
    ["墨黑", JSON.stringify({ 颜色: "墨黑", 材质: "铝合金" }), sku]);
  const specChanged = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 409,
    body: { addressId: buyer.addressId, cartItemIds: [item.id], submissionKey, quoteToken: first.data.quoteToken },
  });
  assert.equal(specChanged.data.code, "QUOTE_CHANGED");
  assert.deepEqual(await untouched(), { orders: 0, stock: 10, cartQuantity: 1 });

  // 新报价已展示墨黑；随后只调整规格 JSON 的字段顺序，不应被误判为内容变化。
  const second = await preview();
  assert.equal(second.data.items[0].specSummary, "墨黑");
  await write(pool, "UPDATE lm_product_skus SET spec_json = ? WHERE id = ?",
    [JSON.stringify({ 材质: "铝合金", 颜色: "墨黑" }), sku]);
  const created = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201,
    body: { addressId: buyer.addressId, cartItemIds: [item.id], submissionKey, quoteToken: second.data.quoteToken },
  });
  const [savedItem] = await rows(pool, `SELECT product_title AS title, spec_summary AS specSummary
    FROM lm_order_items WHERE order_id = ? AND sku_id = ?`, [created.data.id, sku]);
  assert.deepEqual(savedItem, { title: "规格报价商品 " + key, specSummary: "墨黑" });
  assert.equal(await stock(sku), 9);
  const [ordersAfter] = await rows(pool, `SELECT COUNT(*) AS total FROM lm_orders o
    WHERE o.user_id = ? AND EXISTS (SELECT 1 FROM lm_order_items i WHERE i.order_id = o.id AND i.sku_id = ?)`,
  [buyer.id, sku]);
  assert.equal(ordersAfter.total, 1);

  // 下单后再次修改同一 SKU 的规格与商品标题：同标识重放仍返回原订单与原快照。
  await write(pool, "UPDATE lm_product_skus SET spec_summary = ?, spec_json = ? WHERE id = ?",
    ["新墨黑", JSON.stringify({ 颜色: "新墨黑", 材质: "钛合金" }), sku]);
  await write(pool, "UPDATE lm_products SET title = ? WHERE id = ?", ["规格报价商品已改名 " + key, fixture.insertId]);
  const replay = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 200,
    body: { addressId: buyer.addressId, cartItemIds: [item.id], submissionKey, quoteToken: second.data.quoteToken },
  });
  assert.equal(replay.data.idempotentReplay, true);
  assert.equal(replay.data.orderNo, created.data.orderNo);
  const replayDetail = await request(`/orders/${created.data.orderNo}`, { cookie: buyer.cookie });
  assert.equal(replayDetail.data.items[0].specSummary, "墨黑");
  assert.equal(replayDetail.data.items[0].title, "规格报价商品 " + key);
  assert.equal(await stock(sku), 9);

  // 立即购买路径：同 ID、同价格只改商品标题，旧报价同样失效；不传报价凭据的旧客户端保持兼容。
  const directKey = "r5-direct-" + key;
  const directPreview = await request("/orders/preview", {
    method: "POST", cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1 },
  });
  await write(pool, "UPDATE lm_products SET title = ? WHERE id = ?", ["立即购买改名商品 " + key, fixture.insertId]);
  const titleChanged = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 409,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1, submissionKey: directKey, quoteToken: directPreview.data.quoteToken },
  });
  assert.equal(titleChanged.data.code, "QUOTE_CHANGED");
  const freshPreview = await request("/orders/preview", {
    method: "POST", cookie: buyer.cookie,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1 },
  });
  const directCreated = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1, submissionKey: directKey, quoteToken: freshPreview.data.quoteToken },
  });
  const [directItem] = await rows(pool, `SELECT product_title AS title, spec_summary AS specSummary
    FROM lm_order_items WHERE order_id = ?`, [directCreated.data.id]);
  assert.deepEqual(directItem, { title: "立即购买改名商品 " + key, specSummary: "新墨黑" });
  assert.equal(await stock(sku), 8);

  // 旧客户端不发送 quoteToken：保持原有兼容语义，仍可下单。
  const legacy = await request("/orders", {
    method: "POST", cookie: buyer.cookie, expect: 201,
    body: { addressId: buyer.addressId, skuId: sku, quantity: 1, submissionKey: "r5-legacy-" + key },
  });
  assert.equal(legacy.data.status, "PENDING_PAYMENT");
  assert.equal(await stock(sku), 7);
});

test("连续失败的登录请求被限流", async () => {
  let refused = false;
  for (let index = 0; index < 11; index++) {
    const { status, headers } = await request("/auth/login", { method: "POST", body: { email: "missing@" + domain, password }, expect: null });
    if (status === 429) {
      assert.ok(Number(headers.get("retry-after")) >= 1);
      refused = true;
      break;
    }
    assert.equal(status, 401);
  }
  assert.equal(refused, true);
});
