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
    VALUES (?, '集成测试券', 'FIXED', 2000, 19900, 1, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY)`, [couponCode]);
  const staffEmail = "staff@" + domain;
  await write(pool, "INSERT INTO lm_users (email, nickname, password_hash, role) VALUES (?, '订单管理员', ?, 'STAFF')",
    [staffEmail, await bcrypt.hash(password, 10)]);
  staff = await signIn(staffEmail);

  for (let index = 0; index < 5; index++) {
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
    await write(pool, "DELETE FROM lm_coupons WHERE code = ?", [couponCode]);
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
  const carts = await Promise.all(buyers.map((user) => addCart(user, scarceSku, 1)));
  const orders = await Promise.all(buyers.map((user, index) => checkout(user, carts[index].id, {}, null)));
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
