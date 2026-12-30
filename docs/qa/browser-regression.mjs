#!/usr/bin/env node
/**
 * 落木 Chrome 回归。按 docs/qa/README.md 准备隔离数据库和应用实例。
 *
 *   node docs/qa/browser-regression.mjs
 *   node docs/qa/browser-regression.mjs --only=P1-1-409,P1-cart-late-401-b
 *
 * 截图和 JSON 报告写入 docs/qa/artifacts/。
 */
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash, randomBytes, randomUUID } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const argOf = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
// 默认仍写 docs/qa/artifacts；第四轮实测用 --out 指向 round4，保留旧记录。
const outDir = resolve(repo, argOf("out", "docs/qa/artifacts"));
const requireFromRepo = createRequire(join(repo, "package.json"));
const requireFromServer = createRequire(join(repo, "server", "package.json"));
const bcrypt = requireFromServer("bcryptjs");

try {
  process.loadEnvFile(join(repo, ".env"));
} catch {
  /* 允许完全通过环境变量提供配置。 */
}

const WEB = process.env.QA_WEB ?? "http://127.0.0.1:5186";
const apiOrigin = (process.env.QA_API ?? "http://127.0.0.1:3106").replace(/\/$/, "");
const API = apiOrigin.endsWith("/api") ? apiOrigin : apiOrigin + "/api";
const QA_DB = process.env.QA_DB ?? "luomu_mall_qa6";
const DB_HOST = process.env.DB_HOST ?? "127.0.0.1";
const DB_PORT = Number(process.env.DB_PORT ?? 3306);
const DB_USER = process.env.DB_USER ?? "luomu_app";
const DB_PASSWORD = process.env.DB_PASSWORD;
const DB_PUBLIC_KEY = process.env.DB_SERVER_PUBLIC_KEY;
const password = "QALuomu2026";
const stamp = Date.now().toString(36);
const only = new Set(
  (process.argv.find((arg) => arg.startsWith("--only=")) ?? "")
    .slice("--only=".length)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

if (!DB_PASSWORD) throw new Error("缺少 DB_PASSWORD，无法连接隔离库。");
if (!QA_DB || QA_DB === process.env.DB_NAME || QA_DB === process.env.DB_TEST_NAME) {
  throw new Error(
    `拒绝运行：QA_DB=${QA_DB} 必须是与 DB_NAME/DB_TEST_NAME 不同的隔离库（默认 luomu_mall_qa6）。`,
  );
}
if (!/(qa\d|test)/i.test(QA_DB)) {
  throw new Error(`拒绝运行：QA_DB=${QA_DB} 看起来不是隔离测试库。`);
}

const sql = requireFromServer("mysql2/promise");
const { readFile } = await import("node:fs/promises");
const publicKey = DB_PUBLIC_KEY ? await readFile(resolve(repo, DB_PUBLIC_KEY)) : undefined;
const db = await sql.createConnection({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: QA_DB,
  charset: "utf8mb4_0900_ai_ci",
  timezone: "Z",
  serverPublicKey: publicKey,
});

function wait(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolvePromiseFn) => {
    resolvePromise = resolvePromiseFn;
  });
  return { promise, resolve: resolvePromise };
}

async function waitFor(check, label, timeout = 20_000, interval = 100) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeout) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await wait(interval);
  }
  throw new Error(`超时等待：${label}${lastError ? `（${lastError.message}）` : ""}`);
}

function assert(condition, text) {
  if (!condition) throw new Error(`断言失败：${text}`);
}
assert.equal = (actual, expected, text = "") =>
  assert(actual === expected, `${text ? text + "：" : ""}${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);

function scenarioEnabled(id) {
  return only.size === 0 || only.has(id);
}

async function rows(text, params = []) {
  const [result] = await db.execute(text, params);
  return result;
}

/** 为双标签页会话场景创建隔离临时顾客，直接写入会话避免消耗共享登录限流额度。 */
async function createTabUser(label, nickname) {
  const email = `qa6-tabs-${label}-${stamp}@luomu.demo`;
  const password = "QATabUser2026";
  const result = await rows(
    "INSERT INTO lm_users (email, password_hash, nickname, role) VALUES (?, ?, ?, 'CUSTOMER')",
    [email, await bcrypt.hash(password, 10), nickname],
  );
  return { id: result.insertId, email, password, nickname };
}

async function createSessionToken(userId) {
  const token = randomBytes(32).toString("hex");
  await rows(
    "INSERT INTO lm_user_sessions (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 DAY))",
    [userId, createHash("sha256").update(token).digest("hex")],
  );
  return token;
}

async function tabContext() {
  return browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
    baseURL: WEB,
  });
}

async function setStoreCookie(context, token) {
  await context.addCookies([{
    name: "lm_session",
    value: token,
    url: WEB,
    httpOnly: true,
    sameSite: "Lax",
  }]);
}

async function nicknameOf(userId) {
  const [row] = await rows("SELECT nickname FROM lm_users WHERE id = ?", [userId]);
  return row.nickname;
}

async function apiRequest(path, { method = "GET", body, cookie, headers } = {}) {
  const response = await fetch(API + path, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  const setCookies = response.headers.getSetCookie?.() ?? [];
  const rawCookie = setCookies[0] ?? response.headers.get("set-cookie") ?? "";
  return {
    status: response.status,
    data,
    cookie: rawCookie ? rawCookie.split(";")[0] : undefined,
  };
}

/** 夹具登录；命中每 IP 10 次/分钟的登录限流时等待窗口结束后重试一次。 */
async function apiLogin(email) {
  const attempt = () =>
    apiRequest("/auth/login", { method: "POST", body: { email, password } });
  let login = await attempt();
  if (login.status === 429) {
    await wait(62_000);
    login = await attempt();
  }
  return login;
}

async function browserCookie(context) {
  const cookies = await context.cookies(WEB);
  return cookies.map((item) => `${item.name}=${item.value}`).join("; ");
}

async function pageUser(page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/auth/me");
    return {
      status: response.status,
      data: response.ok ? await response.json() : await response.json().catch(() => null),
    };
  });
}

async function pendingRecord(page, userId, key) {
  return page.evaluate(
    ([owner, submissionKey]) => {
      const name = `luomu.checkout.submission.v2.${owner}.${submissionKey}`;
      const raw = sessionStorage.getItem(name);
      return raw ? JSON.parse(raw) : null;
    },
    [userId, key],
  );
}

async function storageMarker(page, name) {
  return page.evaluate((marker) => {
    const raw = sessionStorage.getItem(marker);
    return raw ? JSON.parse(raw) : null;
  }, name);
}

async function setBeginMarker(page, key, userId) {
  await page.evaluate(
    ([submissionKey, owner]) => {
      sessionStorage.setItem(
        `luomu.checkout.begin.${submissionKey}`,
        JSON.stringify({ userId: owner, at: Date.now() }),
      );
    },
    [key, userId],
  );
}

async function fillRemark(page, value) {
  const details = page.locator(".lm-remark-details");
  await details.waitFor({ state: "visible" });
  const open = await details.evaluate((element) => element.hasAttribute("open"));
  if (!open) await details.locator("summary").click();
  const textarea = details.locator("textarea");
  await textarea.fill(value);
  assert((await textarea.inputValue()) === value, `备注应保存为 ${value}`);
}

function visibleSubmit(page) {
  return page.locator(".lm-summary-submit:visible, .lm-sticky-submit:visible").first();
}

async function checkoutReady(page) {
  const button = visibleSubmit(page);
  await button.waitFor({ state: "visible", timeout: 20_000 });
  await waitFor(() => button.isEnabled(), "结算提交按钮可用", 25_000);
}

async function submitCheckout(page) {
  await visibleSubmit(page).click();
}

/**
 * 页面内记录 POST /api/orders 与 GET /api/cart 的最终响应。迟到响应在 SPA 导航后
 * 不一定还能被 Playwright 的 response 事件关联到页面，但旧实例自己的 fetch promise
 * 会收到它。每次调用都会清空上一场景的记录，避免旧场景的响应被误当成当前证据。
 */
async function installFetchRecorder(page) {
  await page.evaluate(() => {
    if (!window.__qaFetchWrapped) {
      window.__qaFetchWrapped = true;
      const realFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        const path = new URL(url, window.location.href).pathname;
        const method = String(
          init?.method ?? (typeof input === "object" ? input.method : "GET"),
        ).toUpperCase();
        if (path === "/api/cart" && method === "GET") {
          try {
            const response = await realFetch(input, init);
            const text = await response
              .clone()
              .text()
              .catch(() => "");
            window.__qaCartResponses.push({ status: response.status, text, at: Date.now() });
            return response;
          } catch (error) {
            window.__qaCartResponses.push({
              error: error instanceof Error ? error.message : String(error),
              at: Date.now(),
            });
            throw error;
          }
        }
        if (path !== "/api/orders" || method !== "POST") return realFetch(input, init);
        let submissionKey;
        try {
          submissionKey = JSON.parse(init?.body)?.submissionKey;
        } catch {
          submissionKey = undefined;
        }
        try {
          const response = await realFetch(input, init);
          const text = await response
            .clone()
            .text()
            .catch(() => "");
          window.__qaOrderResponses.push({
            status: response.status,
            text,
            submissionKey,
            at: Date.now(),
          });
          return response;
        } catch (error) {
          window.__qaOrderResponses.push({
            error: error instanceof Error ? error.message : String(error),
            submissionKey,
            at: Date.now(),
          });
          throw error;
        }
      };
    }
    window.__qaOrderResponses = [];
    window.__qaCartResponses = [];
  });
}

async function fetchOrderRecords(page) {
  return page.evaluate(() => window.__qaOrderResponses ?? []);
}

async function waitFetchOrderRecord(page, key, predicate, label) {
  return waitFor(
    async () => {
      const records = await fetchOrderRecords(page);
      return records.find(
        (record) => record.submissionKey === key && predicate(record),
      );
    },
    label,
    25_000,
  );
}

async function fetchCartRecords(page) {
  return page.evaluate(() => window.__qaCartResponses ?? []);
}

async function waitFetchCartRecord(page, predicate, label, timeout = 25_000) {
  return waitFor(
    async () => (await fetchCartRecords(page)).find(predicate),
    label,
    timeout,
  );
}

/** 统计页面派发的全局退出事件；旧会话迟到的响应必须保持为 0。 */
async function installSignoutRecorder(page) {
  await page.evaluate(() => {
    window.__qaSignouts = [];
    if (window.__qaSignoutWrapped) return;
    window.__qaSignoutWrapped = true;
    window.addEventListener("luomu:store-signout", () => {
      window.__qaSignouts.push({ at: Date.now(), type: "luomu:store-signout" });
    });
  });
}

async function signoutEvents(page) {
  return page.evaluate(() => window.__qaSignouts ?? []);
}

async function cartBadgeCount(page) {
  const label = await page.locator(".lm-bag-link").getAttribute("aria-label");
  const matched = /(\d+)/.exec(label ?? "");
  return matched ? Number(matched[1]) : null;
}

function orderPostCount() {
  return bucket.requests.filter(
    (entry) => entry.path === "/api/orders" && entry.method === "POST",
  ).length;
}

/** 会话与购物袋相关的请求顺序，写入报告供验收文档核对。 */
function apiTimeline(fromAt) {
  const watched = new Set([
    "/api/orders",
    "/api/cart",
    "/api/auth/me",
    "/api/auth/login",
    "/api/auth/logout",
  ]);
  return bucket.responses
    .filter(
      (entry) =>
        entry.at >= fromAt &&
        (watched.has(entry.path) || entry.path.startsWith("/api/orders/")),
    )
    .map((entry) => ({
      at: new Date(entry.at).toISOString(),
      method: entry.method,
      path: entry.path,
      status: entry.status,
    }));
}

async function openDirectCheckout(page, skuId, key, userId, quantity = 1) {
  await page.goto(WEB + "/");
  await setBeginMarker(page, key, userId);
  await page.goto(
    `${WEB}/checkout?skuId=${encodeURIComponent(skuId)}&quantity=${quantity}&submission=${encodeURIComponent(key)}`,
  );
  await checkoutReady(page);
}

/**
 * 打开立即购买结算页，并等待两次页面加载各自的购物袋刷新都落定后再返回。
 * 这样随后登记的 `network.cartQueue` 请求门只会捕获下单/查单成功后的那次刷新，
 * 不会误拦页面加载时的购物袋请求。
 */
async function openDirectCheckoutForCartRace(page, skuId, key, userId, quantity = 1) {
  const plainCart = () =>
    page
      .waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/cart" &&
          response.request().method() === "GET",
        { timeout: 20_000 },
      )
      .catch(() => undefined);
  const first = plainCart();
  await page.goto(WEB + "/");
  await first;
  await setBeginMarker(page, key, userId);
  const second = plainCart();
  await page.goto(
    `${WEB}/checkout?skuId=${encodeURIComponent(skuId)}&quantity=${quantity}&submission=${encodeURIComponent(key)}`,
  );
  await checkoutReady(page);
  await second;
  await wait(200);
}

async function backToCartAndReturn(page) {
  // 购物袋页面的数据请求在进入 /cart 时发出；返回前先等它落定，避免把「仍在挂载的
  // 结算页」当成已离开的页面。
  const cartLoaded = page
    .waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/cart" &&
        response.request().method() === "GET",
      { timeout: 15_000 },
    )
    .catch(() => undefined);
  await page.locator("a.lm-back-link").click();
  await page.waitForURL((url) => url.pathname === "/cart");
  // URL 变化早于 React 提交路由：必须等购物袋页面的可见标志出现，确认结算界面已卸载，
  // 再执行浏览器返回；否则 goBack 可能在路由仍是 /checkout 时触发，返回后停留在结算页。
  await page.locator('h1:has-text("购物袋")').waitFor({ state: "visible", timeout: 20_000 });
  await cartLoaded;
  await waitFor(
    async () => (await page.locator(".lm-checkout-page").count()) === 0,
    "结算界面已卸载",
    15_000,
  );
  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/checkout");
  // 返回后同样等 URL 与恢复页渲染都完成，避免后续断言读到过渡状态。
  try {
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
  } catch {
    const markers = await page.evaluate(() =>
      Object.fromEntries(
        Object.keys(sessionStorage)
          .filter((name) => name.startsWith("luomu.checkout."))
          .map((name) => [name, sessionStorage.getItem(name)]),
      ),
    );
    const body = (await page.locator("body").innerText()).slice(0, 400);
    throw new Error(
      `返回结算后应进入恢复页，实际 url=${page.url()}；markers=${JSON.stringify(markers)}；body=${body}`,
    );
  }
}

async function queryAction(page) {
  await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 15_000 });
  const queryButton = page
    .locator(".lm-recovery-actions button")
    .filter({ hasText: /确认提交结果|再次查询|重新查询/ })
    .first();
  await queryButton.waitFor({ state: "visible", timeout: 15_000 });
  await queryButton.click();
}

async function queryAndOpenOrder(page, orderNo) {
  await queryAction(page);
  await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 20_000 });
}

async function queryUntilMissing(page) {
  await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 15_000 });
  const queryButton = page
    .locator(".lm-recovery-actions button")
    .filter({ hasText: /确认提交结果|再次查询|重新查询/ })
    .first();
  await queryButton.waitFor({ state: "visible", timeout: 15_000 });
  await queryButton.click();
  const continueButton = page.locator('button:has-text("继续购买")').first();
  await continueButton.waitFor({ state: "visible", timeout: 20_000 });
  return continueButton;
}

async function continuePurchase(page) {
  const button = page.locator('button:has-text("继续购买")').first();
  await button.click();
  await page.locator(".lm-resume-context").waitFor({ state: "visible", timeout: 15_000 });
  await checkoutReady(page);
}

function watchPage(page, bucket) {
  const pending = new WeakMap();
  page.on("request", (request) => {
    const url = new URL(request.url());
    const entry = {
      at: Date.now(),
      method: request.method(),
      path: url.pathname,
      body: request.postDataJSON?.() ?? undefined,
    };
    pending.set(request, entry);
    bucket.requests.push(entry);
  });
  page.on("response", (response) => {
    const request = response.request();
    const url = new URL(response.url());
    const entry = pending.get(request) ?? {
      at: Date.now(),
      method: request.method(),
      path: url.pathname,
      body: request.postDataJSON?.() ?? undefined,
    };
    entry.status = response.status();
    bucket.responses.push(entry);
    if (url.pathname === "/api/orders" && request.method() === "POST") {
      response
        .json()
        .then((body) => {
          entry.data = body;
        })
        .catch(() => {
          entry.data = undefined;
        });
    }
    if (url.pathname === "/api/orders/preview" && request.method() === "POST") {
      response
        .json()
        .then((body) => {
          entry.data = body;
          bucket.previews.push({ request: entry.body, response: body, status: response.status() });
        })
        .catch(() => {});
    }
  });
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    bucket.failed.push({
      at: Date.now(),
      method: request.method(),
      path: url.pathname,
      error: request.failure()?.errorText,
    });
  });
  page.on("pageerror", (error) => {
    bucket.pageErrors.push({ at: Date.now(), message: error.message });
  });
  page.on("console", (message) => {
    if (message.type() === "error") bucket.consoleErrors.push({ at: Date.now(), text: message.text() });
  });
  return bucket;
}

function holdResponse(queue, job = {}) {
  const ready = deferred();
  const release = deferred();
  queue.push(async (route) => {
    job.route = route;
    job.request = route.request();
    job.postData = route.request().postDataJSON();
    job.heldAt = Date.now();
    ready.resolve();
    const action = await release.promise;
    job.action = action;
    job.releasedAt = Date.now();
    try {
      if (action.type === "continue") return await route.continue();
      if (action.type === "abort") return await route.abort("failed");
      if (action.type === "fulfill") return await route.fulfill(action.response);
      if (action.type === "server-logout-then-continue") {
        // 让服务端真实注销当前 Cookie 的会话，再把请求放行，得到真实 401 AUTH_REQUIRED。
        const cookie = job.request.headers()["cookie"] ?? "";
        const logout = await apiRequest("/auth/logout", { method: "POST", cookie });
        job.logoutStatus = logout.status;
        return await route.continue();
      }
      if (action.type === "proxy") {
        // 先真实请求服务端并记录状态，再把同一响应交还给仍挂起的旧实例。
        const response = await route.fetch();
        job.serverStatus = response.status();
        job.serverBody = await response.text();
        return await route.fulfill({
          status: job.serverStatus,
          headers: response.headers(),
          body: job.serverBody,
        });
      }
      return await route.continue();
    } catch (error) {
      job.error = error instanceof Error ? error.message : String(error);
      // 页面可能已先一步取消该请求（例如前端真实超时后 abort），记录而不抛出，
      // 避免在路由回调里产生未处理的拒绝。
    }
  });
  return { ready: ready.promise, release: (action) => release.resolve(action), job };
}

async function installOrderRouter(page, state) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/orders" && request.method() === "POST") {
      const gate = state.orderQueue.shift();
      if (gate) return gate(route);
    }
    if (path === "/api/cart" && request.method() === "GET") {
      const gate = state.cartQueue.shift();
      if (gate) return gate(route);
    }
    if (path === "/api/orders/preview" && request.method() === "POST" && state.previewHook) {
      const hook = state.previewHook;
      state.previewHook = null;
      await hook();
    }
    return route.continue();
  });
}

/**
 * 在已经打开的登录表单上提交并等待页头显示目标账户。登录端限流为每 IP 10 次/分钟，
 * 场景连续切换账户时可能撞上窗口；这里只等待窗口结束并重试一次，不改动应用行为。
 */
async function submitLogin(page, user) {
  await page.locator('input[name="email"]').waitFor({ state: "visible", timeout: 15_000 });
  for (let attempt = 1; attempt <= 2; attempt++) {
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(user.password);
    await page.locator('.lm-auth-form button.lm-btn.primary').click();
    const outcome = await waitFor(
      async () => {
        const chip = page.locator(".lm-user-chip");
        if ((await chip.count()) > 0 && (await chip.first().innerText()).includes(user.nickname)) {
          return "ok";
        }
        const body = await page.locator("body").innerText().catch(() => "");
        return body.includes("操作过于频繁") ? "limited" : "";
      },
      `登录结果（${user.nickname}）`,
      20_000,
    );
    if (outcome === "ok") return;
    if (attempt === 2) throw new Error(`登录 ${user.nickname} 在限流重试后仍失败`);
    await wait(62_000);
  }
}

async function loginViaUi(page, user, redirect = "/") {
  const target =
    WEB + "/login" + (redirect && redirect !== "/" ? `?redirect=${encodeURIComponent(redirect)}` : "");
  await page.goto(target);
  await submitLogin(page, user);
}

/** 页头账户控件：匿名时是「账户与订单」图标，登录后是昵称 + 「展开账户菜单」。 */
async function openAccountMenu(page) {
  const trigger = page
    .locator('button[aria-label="账户与订单"], button[aria-label="展开账户菜单"]')
    .first();
  await trigger.click();
  await page.locator(".lm-popover").waitFor({ state: "visible", timeout: 10_000 });
}

/** 从页头账户菜单进入我的订单；首页不渲染独立的订单快捷链接。 */
async function goToOrders(page) {
  await openAccountMenu(page);
  await page.locator('.lm-popover a[href="/orders"]').click();
}

async function loginViaHeader(page, user) {
  // SPA 登录：保留同标签页内旧结算实例仍挂起的请求及其回调。
  await openAccountMenu(page);
  await page.locator('.lm-popover a[href="/login"]').click();
  await page.waitForURL((url) => url.pathname === "/login", { timeout: 15_000 });
  await submitLogin(page, user);
}

/** 在同一 SPA 标签页内退出当前账户并登录下一个账户，等待页头与 /api/auth/me 都切换。 */
async function switchAccount(page, from, to) {
  await logoutViaUi(page);
  await loginViaHeader(page, to);
  await waitFor(
    async () => {
      const me = await pageUser(page);
      return me.status === 200 && me.data?.id === to.id;
    },
    `切换到账户 ${to.nickname}`,
    20_000,
  );
  await waitFor(
    async () => (await page.locator(".lm-user-chip").innerText()).includes(to.nickname),
    `页头显示 ${to.nickname}`,
    10_000,
  );
  return { from: from.nickname, to: to.nickname, me: await pageUser(page) };
}

async function logoutViaUi(page) {
  await openAccountMenu(page);
  await page.locator('.lm-popover button:has-text("退出登录")').click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 15_000 });
  await page
    .locator('button[aria-label="账户与订单"]')
    .waitFor({ state: "visible", timeout: 15_000 });
}

async function addCartItem(cookie, skuId, quantity) {
  const result = await apiRequest("/cart/items", {
    method: "POST",
    body: { skuId, quantity },
    cookie,
  });
  assert(result.status === 201, `加入购物袋应返回 201，实际 ${result.status}`);
  return result.data;
}

async function businessByKey(userId, key) {
  const [order] = await rows(
    `SELECT o.id, o.order_no AS orderNo, o.status, o.buyer_remark AS buyerRemark,
            o.address_snapshot_json AS addressSnapshot, o.coupon_code AS couponCode
     FROM lm_order_submissions s JOIN lm_orders o ON o.id = s.order_id AND o.user_id = s.user_id
     WHERE s.user_id = ? AND s.submission_key = ?`,
    [userId, key],
  );
  if (!order) return { order: null };
  const [items] = await rows(
    "SELECT COUNT(*) AS total FROM lm_order_items WHERE order_id = ?",
    [order.id],
  );
  const [events] = await rows(
    "SELECT COUNT(*) AS total FROM lm_order_events WHERE order_id = ?",
    [order.id],
  );
  const [submissions] = await rows(
    "SELECT COUNT(*) AS total FROM lm_order_submissions WHERE user_id = ? AND submission_key = ?",
    [userId, key],
  );
  return {
    order,
    items: items.total,
    events: events.total,
    submissions: submissions.total,
  };
}

async function skuState(skuId) {
  const [row] = await rows("SELECT stock, price_cents AS price, spec_summary AS spec FROM lm_product_skus WHERE id = ?", [skuId]);
  return row;
}

async function couponState(code) {
  const [row] = await rows("SELECT used_count AS used FROM lm_coupons WHERE code = ?", [code]);
  return row;
}

async function cartCount(userId, skuId) {
  const [row] = await rows("SELECT COUNT(*) AS total FROM lm_cart_items WHERE user_id = ? AND sku_id = ?", [userId, skuId]);
  return row.total;
}

const report = {
  stamp,
  database: QA_DB,
  api: API,
  web: WEB,
  startedAt: new Date().toISOString(),
  fixtures: {},
  scenarios: [],
  consoleErrors: [],
};
let currentScenario;
let browser;
let context;
let page;
let bucket;
let shared;
let network;

async function runScenario(id, title, fn) {
  if (!scenarioEnabled(id)) return;
  currentScenario = { id, title, status: "running", startedAt: new Date().toISOString(), checks: {} };
  report.scenarios.push(currentScenario);
  console.log(`\n[QA] ${id} ${title}`);
  try {
    await fn(currentScenario);
    currentScenario.status = "passed";
    console.log(`[QA] ${id} 通过`);
  } catch (error) {
    currentScenario.status = "failed";
    currentScenario.error = error instanceof Error ? error.stack ?? error.message : String(error);
    console.error(`[QA] ${id} 失败：`, error);
    try {
      await page.screenshot({ path: join(outDir, `failure-${id}.png`), fullPage: true });
    } catch {
      /* 页面可能已关闭。 */
    }
    throw error;
  } finally {
    currentScenario.finishedAt = new Date().toISOString();
  }
}

function check(scenario, name, value) {
  scenario.checks[name] = value;
}

async function main() {
  const playwright = (() => {
    const candidates = [process.env.PLAYWRIGHT_MODULE, "playwright", "playwright-core"];
    for (const name of candidates) {
      if (!name) continue;
      try {
        return requireFromRepo(name);
      } catch {
        /* 尝试下一个。 */
      }
    }
    const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
    return requireFromRepo(join(globalRoot, "@playwright", "cli", "node_modules", "playwright"));
  })();
  const chromium = playwright.chromium;

  const chromePath =
    process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
  } catch {
    browser = await chromium.launch({ channel: "chrome", headless: true });
  }
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
    baseURL: WEB,
  });
  page = await context.newPage();
  bucket = watchPage(page, { requests: [], responses: [], previews: [], failed: [], pageErrors: [], consoleErrors: [] });
  network = { orderQueue: [], cartQueue: [], previewHook: null };
  await installOrderRouter(page, network);

  // ---- 隔离夹具 ----
  const [category] = await rows("SELECT id FROM lm_categories WHERE parent_id IS NULL ORDER BY id LIMIT 1");
  if (!category) throw new Error("隔离库缺少分类，请先执行 pnpm db:init。");
  const productIds = {};
  const skus = {};
  const specBase = 24900;
  const skuNames = [
    "race409",
    "raceQuery5xx",
    "raceQueryAbort",
    "old201",
    "raceConcurrent",
    "quoteChange",
    "buyNow",
    "storageBlocked",
    "addressDrift",
    "authOther",
    "authSame",
    "authReal401",
    "normalCart",
    "newTab",
    // 第七轮：迟到购物袋响应场景各用独立 SKU，便于在报告中区分请求来源。
    "cartLate401B",
    "cartLate401Relogin",
    "cartQuery401",
    "cartLate200",
    "cartReal401",
    "cartNetwork",
    "cart5xx",
    "cartBadge",
    "legacyRecord",
    "realTimeout",
  ];
  for (const [index, name] of skuNames.entries()) {
    const spuCode = `QA6-${stamp}-${index}`;
    const skuCode = `QA6-${stamp}-${index}-S`;
    const product = await rows(
      `INSERT INTO lm_products (spu_code, category_id, title, subtitle, brand, description, status, sales_count)
       VALUES (?, ?, ?, ?, 'QA6', '隔离库第六轮浏览器回归夹具', 'ON_SALE', 50)`,
      [spuCode, category.id, `QA6 夹具 ${name} ${stamp}`, `QA6 ${name}`],
    );
    const sku = await rows(
      `INSERT INTO lm_product_skus
       (product_id, sku_code, spec_json, spec_summary, price_cents, original_price_cents, cost_cents, stock, is_active)
       VALUES (?, ?, ?, '原色 · 榉木', ?, ?, 1000, 200, TRUE)`,
      [product.insertId, skuCode, JSON.stringify({ 颜色: "原色", 材质: "榉木" }), specBase, specBase],
    );
    productIds[name] = product.insertId;
    skus[name] = {
      name,
      id: sku.insertId,
      productId: product.insertId,
      skuCode,
      price: specBase,
      stock: 200,
    };
  }
  const couponCode = `QA6C-${stamp}`;
  await rows(
    `INSERT INTO lm_coupons
     (code, title, discount_type, discount_value, min_order_cents, max_discount_cents,
      total_quota, used_count, starts_at, ends_at, is_active)
     VALUES (?, 'QA6 竞态测试券', 'FIXED', 700, 0, NULL, 100, 0,
      NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY, TRUE)`,
    [couponCode],
  );
  // 只保留本轮测试券可用，避免重复运行的优惠券卡片堆满结算页。
  await rows("UPDATE lm_coupons SET is_active = FALSE WHERE code LIKE 'QA6C-%' AND code <> ?", [
    couponCode,
  ]);

  const users = {};
  for (const label of ["A", "B"]) {
    const email = `qa6-${label.toLowerCase()}@luomu.demo`;
    const nickname = `QA6 顾客 ${label}`;
    let login = await apiLogin(email);
    if (login.status !== 200) {
      const register = await apiRequest("/auth/register", {
        method: "POST",
        body: { email, nickname, password },
      });
      assert(
        register.status === 201 || register.status === 409,
        `注册 ${label} 应返回 201/409，实际 ${register.status}`,
      );
      login = await apiLogin(email);
    }
    assert(login.status === 200 && login.cookie, `登录 ${label} 失败：${login.status}`);
    users[label] = {
      email,
      nickname,
      password,
      id: login.data.id,
      cookie: login.cookie,
    };
  }

  const userA = users.A;
  const userB = users.B;
  // 同一隔离库重复运行时清理购物袋和漂移用临时地址，避免历史条目混入结算范围。
  await rows("DELETE FROM lm_cart_items WHERE user_id IN (?, ?)", [userA.id, userB.id]);
  await rows("DELETE FROM lm_addresses WHERE user_id IN (?, ?) AND is_default = FALSE", [
    userA.id,
    userB.id,
  ]);
  // 第七轮夹具：账户 B 常驻 1 件商品，用于验证切换账户后角标来自当前账户自身刷新。
  await addCartItem(userB.cookie, skus.cartBadge.id, 1);
  for (const [label, user] of Object.entries(users)) {
    const listed = await apiRequest("/addresses", { cookie: user.cookie });
    assert(listed.status === 200, `读取地址 ${label} 失败：${listed.status}`);
    let address = listed.data.find((item) => Boolean(item.isDefault)) ?? listed.data[0];
    if (!address) {
      const saved = await apiRequest("/addresses", {
        method: "POST",
        body: {
          recipientName: `QA6 顾客 ${label}`,
          phone: "00000000000",
          province: "测试省",
          city: "测试市",
          district: "测试区",
          detail: `QA6 虚构地址 ${label} 1 号`,
          isDefault: true,
        },
        cookie: user.cookie,
      });
      assert(saved.status === 201, `创建地址 ${label} 失败：${saved.status}`);
      address = saved.data;
    }
    user.address = address;
  }
  report.fixtures = {
    users: Object.fromEntries(
      Object.entries(users).map(([label, user]) => [
        label,
        { id: user.id, email: user.email, nickname: user.nickname, addressId: user.address.id },
      ]),
    ),
    skus: Object.fromEntries(Object.entries(skus).map(([name, sku]) => [name, { id: sku.id, productId: sku.productId, skuCode: sku.skuCode }])),
    couponCode,
    cartBadge: { skuId: skus.cartBadge.id, userBCartQuantity: 1 },
    note: "所有账户、地址、商品、优惠券均为本轮隔离库虚构夹具。",
  };

  shared = { users, userA, userB, skus, productIds, couponCode, specBase };
  await loginViaUi(page, userA);

  // ---- P1-1 ----
  await runScenario("P1-1-409", "旧 409 只能修改它所属的待确认记录", async (scenario) => {
    const key = `qa6-409-${stamp}-${randomUUID()}`;
    const sku = skus.race409;
    const first = holdResponse(network.orderQueue);
    await openDirectCheckout(page, sku.id, key, userA.id);
    await installFetchRecorder(page);
    await submitCheckout(page);
    await first.ready;
    const firstBody = first.job.postData;
    check(scenario, "firstPost", { submissionKey: firstBody.submissionKey, buyerRemark: firstBody.buyerRemark ?? null });

    await backToCartAndReturn(page);
    await queryUntilMissing(page);
    const savedBefore = await pendingRecord(page, userA.id, key);
    check(scenario, "recordBeforeNewAttempt", Boolean(savedBefore));
    await continuePurchase(page);
    const newRemark = `QA6 新备注-${stamp}`;
    await fillRemark(page, newRemark);
    check(scenario, "remarkInNewInstance", await page.locator(".lm-remark-details textarea").inputValue());

    const second = holdResponse(network.orderQueue);
    await submitCheckout(page);
    await second.ready;
    check(scenario, "secondPostRemark", second.job.postData.buyerRemark);
    await second.release({ type: "abort" });
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
    const recordAfterSecond = await pendingRecord(page, userA.id, key);
    assert(recordAfterSecond, "第二次尝试的待确认记录应已保存");
    assert(recordAfterSecond.payload.buyerRemark === newRemark, "新记录应保留第二次尝试的备注");
    const secondAttemptId = recordAfterSecond.attemptId;
    assert(secondAttemptId, "新记录应带有本次尝试身份");
    check(scenario, "recordAfterSecondAttempt", {
      buyerRemark: recordAfterSecond.payload.buyerRemark,
      attemptId: secondAttemptId,
      lastError: recordAfterSecond.lastError,
    });

    // 第一次请求的报价基于旧价格；第二次尝试后改价，释放第一次请求得到真实 409 QUOTE_CHANGED。
    const nextPrice = sku.price + 1000;
    await rows("UPDATE lm_product_skus SET price_cents = ? WHERE id = ?", [nextPrice, sku.id]);
    const releasedAt = Date.now();
    await first.release({ type: "proxy" });
    await waitFor(() => first.job.serverStatus !== undefined, "第一次请求服务端落定", 25_000);
    check(scenario, "firstServerResponse", {
      status: first.job.serverStatus,
      body: first.job.serverBody,
    });
    assert(first.job.serverStatus === 409, `服务端应返回 409，实际 ${first.job.serverStatus}`);
    const conflictRecord = await waitFetchOrderRecord(
      page,
      key,
      (record) => record.status === 409,
      "旧结算实例收到 409",
    );
    const conflict = JSON.parse(conflictRecord.text);
    await wait(500);
    check(scenario, "firstResponse", {
      status: conflictRecord.status,
      data: conflict,
      serverStatus: first.job.serverStatus,
    });
    assert(
      conflict.code === "QUOTE_CHANGED",
      `第一次请求应为 QUOTE_CHANGED，实际 ${conflict.code}`,
    );
    const recordAfterOld409 = await pendingRecord(page, userA.id, key);
    assert(recordAfterOld409, "旧 409 到达后新记录不得被删除");
    assert(
      recordAfterOld409.attemptId === secondAttemptId,
      "旧 409 不得改写新尝试的身份或内容",
    );
    assert(
      recordAfterOld409.payload.buyerRemark === newRemark,
      "旧 409 不得改写新尝试的备注",
    );
    check(scenario, "recordAfterOld409", {
      buyerRemark: recordAfterOld409.payload.buyerRemark,
      attemptId: recordAfterOld409.attemptId,
      lastError: recordAfterOld409.lastError,
    });
    check(scenario, "pageAfterOld409", {
      url: page.url(),
      recoveryVisible: (await page.locator(".lm-recovery-card").count()) > 0,
    });

    // 刷新后仍能继续恢复，并在查询无记录后开放「继续购买」。
    await page.reload();
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
    const details = page.locator(".lm-recovery-summary-box");
    await details.locator("summary").click();
    const summaryText = await details.innerText();
    assert(summaryText.includes(newRemark), "刷新后的只读摘要应保留第二次尝试的备注");
    const continueButton = await queryUntilMissing(page);
    check(scenario, "afterRefresh", {
      url: page.url(),
      remarkVisible: summaryText.includes(newRemark),
      continueVisible: await continueButton.isVisible(),
      record: await pendingRecord(page, userA.id, key),
    });
    await page.screenshot({ path: join(outDir, "p1-1-old-409-keeps-new-record.png"), fullPage: true });
    await rows("UPDATE lm_product_skus SET price_cents = ? WHERE id = ?", [sku.price, sku.id]);
    check(scenario, "business", await businessByKey(userA.id, key));
  });

  for (const variant of [
    { id: "P1-1-late-5xx", name: "raceQuery5xx", action: "fulfill" },
    { id: "P1-1-late-network", name: "raceQueryAbort", action: "abort" },
  ]) {
    await runScenario(variant.id, `已解决的原单不被迟到的 ${variant.action} 重新变成待确认`, async (scenario) => {
      const key = `qa6-resolved-${variant.name}-${stamp}-${randomUUID()}`;
      const sku = skus[variant.name];
      const gate = holdResponse(network.orderQueue);
      await openDirectCheckout(page, sku.id, key, userA.id);
      await installFetchRecorder(page);
      await submitCheckout(page);
      await gate.ready;
      const body = gate.job.postData;
      const cookie = await browserCookie(context);
      const created = await apiRequest("/orders", { method: "POST", body, cookie });
      assert(created.status === 201, `独立创建真实订单应返回 201，实际 ${created.status}`);
      const orderNo = created.data.orderNo;
      check(scenario, "realOrder", { orderNo, status: created.status });

      await backToCartAndReturn(page);
      await queryAndOpenOrder(page, orderNo);
      await page.locator(".lm-page-head, main").first().waitFor({ state: "visible" });
      const recordAfterResolve = await pendingRecord(page, userA.id, key);
      assert(recordAfterResolve === null, "只读查询打开原单后应清除待确认记录");
      check(scenario, "recordAfterResolve", recordAfterResolve);

      const releasedAt = Date.now();
      await gate.release(
        variant.action === "abort"
          ? { type: "abort" }
          : {
              type: "fulfill",
              response: {
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ code: "INTERNAL_ERROR", error: "QA6 模拟迟到 5xx" }),
              },
            },
      );
      const lateRecord = await waitFetchOrderRecord(
        page,
        key,
        (record) =>
          variant.action === "abort" ? Boolean(record.error) : record.status === 503,
        "旧结算实例收到迟到的失败",
      );
      await wait(500);
      assert(page.url().endsWith(`/orders/${orderNo}`), "迟到的旧响应不得让页面离开当前订单");
      assert((await pendingRecord(page, userA.id, key)) === null, "迟到的旧响应不得重建已清除的记录");
      check(scenario, "afterLateResponse", {
        url: page.url(),
        record: await pendingRecord(page, userA.id, key),
        lateClientResponse: lateRecord,
        lateOrderRequests: bucket.responses.filter(
          (entry) => entry.path === "/api/orders" && entry.at >= releasedAt,
        ).length,
      });
      await page.screenshot({
        path: join(outDir, `${variant.id.toLowerCase()}-stays-on-order.png`),
        fullPage: true,
      });
      check(scenario, "business", await businessByKey(userA.id, key));
    });
  }

  await runScenario("P1-1-old-201", "新实例仍在结算时，旧 201 不跳转也不清理新记录", async (scenario) => {
    const key = `qa6-old201-${stamp}-${randomUUID()}`;
    const sku = skus.old201;
    const first = holdResponse(network.orderQueue);
    await openDirectCheckout(page, sku.id, key, userA.id);
    await installFetchRecorder(page);
    await submitCheckout(page);
    await first.ready;
    const firstBody = first.job.postData;

    await backToCartAndReturn(page);
    await queryUntilMissing(page);
    await continuePurchase(page);
    const newRemark = `QA6 旧 201 新备注-${stamp}`;
    await fillRemark(page, newRemark);
    const second = holdResponse(network.orderQueue);
    await submitCheckout(page);
    await second.ready;
    const recordBeforeOldSuccess = await pendingRecord(page, userA.id, key);
    assert(recordBeforeOldSuccess, "第二次尝试的待确认记录应存在");
    assert(recordBeforeOldSuccess.payload.buyerRemark === newRemark, "第二次尝试的备注应保存");
    check(scenario, "recordBeforeOldSuccess", {
      buyerRemark: recordBeforeOldSuccess.payload.buyerRemark,
      attemptId: recordBeforeOldSuccess.attemptId,
      submitLabel: await visibleSubmit(page).innerText(),
      queryPanelVisible: (await page.locator(".lm-original-query").count()) > 0,
    });

    const releasedAt = Date.now();
    await first.release({ type: "proxy" });
    await waitFor(() => first.job.serverStatus !== undefined, "第一次请求服务端落定", 25_000);
    const createdRecord = await waitFetchOrderRecord(
      page,
      key,
      (record) => record.status === 200 || record.status === 201,
      "旧结算实例收到成功响应",
    );
    const created = JSON.parse(createdRecord.text);
    assert(createdRecord.status === 201, `第一次请求应返回 201，实际 ${createdRecord.status}`);
    const orderNo = created.orderNo;
    check(scenario, "firstResponse", {
      serverStatus: first.job.serverStatus,
      clientStatus: createdRecord.status,
    });
    await wait(600);
    assert(page.url().includes("/checkout"), "旧实例的 201 不得让当前页面跳转");
    const recordAfterOldSuccess = await pendingRecord(page, userA.id, key);
    assert(recordAfterOldSuccess, "旧 201 不得清理新记录");
    assert(
      recordAfterOldSuccess.attemptId === recordBeforeOldSuccess.attemptId &&
        recordAfterOldSuccess.payload.buyerRemark === newRemark,
      "旧 201 不得覆盖新记录",
    );
    check(scenario, "afterOldSuccess", {
      url: page.url(),
      record: recordAfterOldSuccess,
      submitLabel: await visibleSubmit(page).innerText(),
      queryPanelVisible: (await page.locator(".lm-original-query").count()) > 0,
      oldOrderNo: orderNo,
      oldRequestSubmissionKey: firstBody.submissionKey,
    });

    // 当前页面仍在结算（第二次提交仍挂起）：直接从「查询原提交」只读打开原单。
    const beforeQueryPosts = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    await page.locator(".lm-original-query button").first().click();
    await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 20_000 });
    const afterQueryPosts = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    assert(afterQueryPosts === beforeQueryPosts, "只读查询不得补发 POST /api/orders");
    assert((await pendingRecord(page, userA.id, key)) === null, "查询打开原单后应清除记录");

    // 查询已解决后才放行第二次尝试的丢失响应：不得重建记录或离开当前订单。
    await second.release({ type: "abort" });
    await waitFetchOrderRecord(
      page,
      key,
      (record) => Boolean(record.error),
      "第二次尝试收到丢失响应",
    );
    await wait(500);
    assert(page.url().endsWith(`/orders/${orderNo}`), "查询后迟到的失败不得离开当前订单");
    assert((await pendingRecord(page, userA.id, key)) === null, "查询后迟到的失败不得重建记录");
    check(scenario, "recoveredByQuery", {
      orderNo,
      postsAfterQuery: afterQueryPosts - beforeQueryPosts,
      url: page.url(),
      recordAfterLateFailure: await pendingRecord(page, userA.id, key),
    });
    check(scenario, "business", await businessByKey(userA.id, key));
    shared.old201Key = key;
    shared.old201OrderNo = orderNo;
    await page.screenshot({ path: join(outDir, "p1-1-old-201-recovered-order.png"), fullPage: true });
  });

  await runScenario("P1-1-concurrent", "同标识并发提交只落一笔订单且副作用各一次", async (scenario) => {
    const cookie = await browserCookie(context);
    await addCartItem(cookie, skus.raceConcurrent.id, 2);
    await page.goto(WEB + "/cart");
    const checkoutButton = page.locator('button:has-text("去结算")').first();
    await checkoutButton.waitFor({ state: "visible", timeout: 20_000 });
    await waitFor(() => checkoutButton.isEnabled(), "购物袋去结算可用", 20_000);
    await checkoutButton.click();
    await page.waitForURL((url) => url.pathname === "/checkout" && url.searchParams.has("submission"));
    const key = new URL(page.url()).searchParams.get("submission");
    await checkoutReady(page);

    const codeInput = page.locator(".lm-code-form input");
    await codeInput.fill(couponCode);
    const couponPreview = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/orders/preview" &&
        response.request().postDataJSON?.()?.couponCode === couponCode,
      { timeout: 20_000 },
    );
    await page.locator('.lm-code-form button:has-text("使用")').click();
    const previewResponse = await couponPreview;
    const preview = await previewResponse.json();
    assert(preview.couponDiscountCents === 700, "优惠券应减免 700 分");
    await checkoutReady(page);

    const gate = holdResponse(network.orderQueue);
    await installFetchRecorder(page);
    await submitCheckout(page);
    await gate.ready;
    const body = gate.job.postData;
    assert(body.couponCode === couponCode, "页面提交应携带优惠码");
    assert(body.cartItemIds.length === 1, "购物袋提交应包含一个条目");

    const nodePromise = apiRequest("/orders", { method: "POST", body, cookie });
    await gate.release({ type: "proxy" });
    await waitFor(() => gate.job.serverStatus !== undefined, "页面请求服务端落定", 25_000);
    const [nodeResult, pageRecord] = await Promise.all([
      nodePromise,
      waitFetchOrderRecord(
        page,
        key,
        (record) => record.status === 200 || record.status === 201,
        "页面请求收到订单",
      ),
    ]);
    const pageResult = { status: pageRecord.status, data: JSON.parse(pageRecord.text) };
    assert(
      [200, 201].includes(nodeResult.status) && [200, 201].includes(pageResult.status),
      `两次同标识请求都应命中订单，实际 ${nodeResult.status}/${pageResult.status}`,
    );
    assert(
      nodeResult.data.orderNo === pageResult.data.orderNo,
      "两次请求必须返回同一订单号",
    );
    const orderNo = nodeResult.data.orderNo;
    assert([nodeResult.status, pageResult.status].includes(201), "应恰有一次首次创建");
    await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 20_000 });

    const business = await businessByKey(userA.id, key);
    const state = await skuState(skus.raceConcurrent.id);
    const coupon = await couponState(couponCode);
    const cart = await cartCount(userA.id, skus.raceConcurrent.id);
    assert(business.items === 1, `订单明细只应有 1 行，实际 ${business.items}`);
    assert(business.events === 1, `订单事件只应有 1 条，实际 ${business.events}`);
    assert(business.submissions === 1, `提交记录只应有 1 条，实际 ${business.submissions}`);
    assert(state.stock === 198, `库存应只扣 2，实际 ${state.stock}`);
    assert(coupon.used === 1, `优惠券应只使用 1 次，实际 ${coupon.used}`);
    assert(cart === 0, `购物袋条目应被消费，实际剩 ${cart}`);
    check(scenario, "race", {
      key,
      orderNo,
      statuses: [nodeResult.status, pageResult.status],
      items: business.items,
      events: business.events,
      submissions: business.submissions,
      stock: state.stock,
      couponUsed: coupon.used,
      cartRows: cart,
    });
    await page.screenshot({ path: join(outDir, "p1-1-concurrent-single-order.png"), fullPage: true });
  });

  await runScenario("P1-1-real-timeout", "真实 20 秒超时后通过只读查询恢复原单", async (scenario) => {
    const key = `qa7-timeout-${stamp}-${randomUUID()}`;
    const sku = skus.realTimeout;
    const gate = holdResponse(network.orderQueue);
    await openDirectCheckout(page, sku.id, key, userA.id);
    await installFetchRecorder(page);
    const postsBeforeSubmit = orderPostCount();
    const submittedAt = Date.now();
    await submitCheckout(page);
    await gate.ready;
    check(scenario, "heldRequest", {
      heldAt: new Date(gate.job.heldAt).toISOString(),
      submittedAt: new Date(submittedAt).toISOString(),
      submissionKey: gate.job.postData?.submissionKey,
    });
    // 不模拟超时：等待前端 ORDER_TIMEOUT_MS = 20s 真实触发 AbortController。
    await waitFor(
      async () => (await page.locator(".lm-recovery-card").count()) > 0,
      "前端真实 20 秒超时进入恢复页",
      30_000,
    );
    const timeoutResult = await waitFetchOrderRecord(
      page,
      key,
      (record) => Boolean(record.error),
      "前端真实超时的客户端结果",
    );
    const record = await pendingRecord(page, userA.id, key);
    assert(record, "真实超时后应保留待确认记录");
    assert(
      typeof record.lastError === "string" && record.lastError.includes("超时"),
      `恢复记录应说明超时，实际 ${record.lastError}`,
    );
    const elapsed = Date.now() - submittedAt;
    assert(elapsed >= 19_000, `应真实等到约 20 秒超时，实际 ${elapsed}ms`);
    check(scenario, "afterRealTimeout", {
      error: timeoutResult.error,
      lastError: record.lastError,
      elapsedMs: elapsed,
      url: page.url(),
      submitLabel: await page.locator(".lm-summary-submit").innerText().catch(() => ""),
    });

    // 原请求从未到达服务端；用同标识、同报价经独立 API 创建原单，只读查询应直接打开它。
    const preview = await waitFor(
      () => bucket.previews.find((item) => item.request?.skuId === sku.id && item.response?.quoteToken),
      "本次试算凭据",
      20_000,
    );
    const cookie = await browserCookie(context);
    const created = await apiRequest("/orders", {
      method: "POST",
      cookie,
      body: {
        skuId: sku.id,
        quantity: 1,
        addressId: preview.request.addressId,
        submissionKey: key,
        quoteToken: preview.response.quoteToken,
      },
    });
    assert(created.status === 201, `独立创建原单应返回 201，实际 ${created.status}`);
    const orderNo = created.data.orderNo;
    await gate.release({ type: "abort" });
    const postsBeforeQuery = orderPostCount();
    await queryAction(page);
    await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 20_000 });
    const postsAfterQuery = orderPostCount();
    assert(postsAfterQuery === postsBeforeQuery, "真实超时后的只读恢复不得补发下单 POST");
    assert((await pendingRecord(page, userA.id, key)) === null, "只读查询打开原单后应清除记录");
    check(scenario, "recoveredByQuery", {
      orderNo,
      url: page.url(),
      orderPostsDuringQuery: postsAfterQuery - postsBeforeQuery,
      pageOrderPosts: postsAfterQuery - postsBeforeSubmit,
      apiOrderPosts: 1,
    });
    await page.screenshot({ path: join(outDir, "p1-1-real-timeout-recovered.png"), fullPage: true });
  });

  // ---- P1-2 ----
  await runScenario("P1-2-account-b", "旧账户的下单 401 不得注销当前账户 B", async (scenario) => {
    const key = `qa6-auth-b-${stamp}-${randomUUID()}`;
    const sku = skus.authOther;
    const gate = holdResponse(network.orderQueue);
    await openDirectCheckout(page, sku.id, key, userA.id);
    await installFetchRecorder(page);
    await submitCheckout(page);
    await gate.ready;
    check(scenario, "heldARequest", { submissionKey: gate.job.postData.submissionKey });

    await logoutViaUi(page);
    await loginViaHeader(page, userB);
    const meB = await pageUser(page);
    assert(meB.status === 200 && meB.data.id === userB.id, "登录后 /auth/me 应为账户 B");
    await goToOrders(page);
    await page.waitForURL((url) => url.pathname === "/orders", { timeout: 15_000 });
    await page.locator("h1:has-text('我的订单')").waitFor({ state: "visible", timeout: 20_000 });
    const recordA = await pendingRecord(page, userA.id, key);
    assert(recordA, "账户 A 的待确认记录应保留");

    const releasedAt = Date.now();
    await gate.release({
      type: "fulfill",
      response: {
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: "AUTH_REQUIRED", error: "QA6 模拟旧会话 401" }),
      },
    });
    const lateB = await waitFetchOrderRecord(
      page,
      key,
      (record) => record.status === 401,
      "旧实例收到 401（账户 B 页面）",
    );
    await wait(700);
    const meAfter = await pageUser(page);
    assert(meAfter.status === 200 && meAfter.data.id === userB.id, "迟到的 A 401 不得影响 B 的会话");
    assert(
      (await page.locator(".lm-user-chip").innerText()).includes(userB.nickname),
      "页头仍应显示账户 B",
    );
    assert(new URL(page.url()).pathname === "/orders", "迟到的 A 401 不得把 B 推到登录页");
    assert((await pendingRecord(page, userA.id, key)) !== null, "A 的待确认记录不得被清除");
    const headers = bucket.requests.filter((entry) => entry.at >= releasedAt);
    check(scenario, "afterLateA401", {
      meB: { status: meAfter.status, id: meAfter.data.id },
      header: await page.locator(".lm-user-chip").innerText(),
      url: page.url(),
      aRecordStillThere: true,
      requestCountAfterRelease: headers.length,
      lateClientResponse: lateB,
    });
    await page.screenshot({ path: join(outDir, "p1-2-late-401-account-b-keeps-b.png"), fullPage: true });
    await logoutViaUi(page);
    await loginViaUi(page, userA);
  });

  await runScenario("P1-2-account-a-relogin", "同一账户退出后重新登录，旧会话 401 不影响新会话", async (scenario) => {
    const key = `qa6-auth-a-${stamp}-${randomUUID()}`;
    const sku = skus.authSame;
    const gate = holdResponse(network.orderQueue);
    await openDirectCheckout(page, sku.id, key, userA.id);
    await installFetchRecorder(page);
    await submitCheckout(page);
    await gate.ready;

    await logoutViaUi(page);
    await loginViaHeader(page, userA);
    const meAfterLogin = await pageUser(page);
    assert(meAfterLogin.status === 200 && meAfterLogin.data.id === userA.id, "重新登录后 /auth/me 应为账户 A");
    const recordBefore = await pendingRecord(page, userA.id, key);
    assert(recordBefore, "重新登录后原待确认记录应仍在");

    const releasedAt = Date.now();
    await gate.release({
      type: "fulfill",
      response: {
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: "AUTH_REQUIRED", error: "QA6 模拟旧会话 401" }),
      },
    });
    const lateA = await waitFetchOrderRecord(
      page,
      key,
      (record) => record.status === 401,
      "旧实例收到 401（同一账户新会话页面）",
    );
    await wait(700);
    const meAfter = await pageUser(page);
    assert(meAfter.status === 200 && meAfter.data.id === userA.id, "旧会话 401 不得注销新会话");
    assert(
      (await page.locator(".lm-user-chip").innerText()).includes(userA.nickname),
      "页头应仍显示账户 A",
    );
    assert(new URL(page.url()).pathname === "/", "旧会话 401 不得触发额外跳转");
    assert((await pendingRecord(page, userA.id, key)) !== null, "A 的待确认记录不得被清除");
    check(scenario, "afterOld401", {
      me: { status: meAfter.status, id: meAfter.data.id },
      url: page.url(),
      header: await page.locator(".lm-user-chip").innerText(),
      recordStillThere: true,
      requestsAfterRelease: bucket.requests.filter((entry) => entry.at >= releasedAt).length,
      lateClientResponse: lateA,
    });
    await page.screenshot({ path: join(outDir, "p1-2-same-account-relogin-stays-logged-in.png"), fullPage: true });
  });

  await runScenario("P1-2-real-401", "当前会话真实失效后重新登录只通过 GET 恢复原单", async (scenario) => {
    const key = `qa6-auth-real-${stamp}-${randomUUID()}`;
    const sku = skus.authReal401;
    await openDirectCheckout(page, sku.id, key, userA.id);
    const preview = await waitFor(
      () => bucket.previews.find((item) => item.request?.skuId === sku.id && item.response?.quoteToken),
      "当前试算凭据",
      20_000,
    );
    const cookie = await browserCookie(context);
    const body = {
      skuId: sku.id,
      quantity: 1,
      addressId: preview.request.addressId,
      submissionKey: key,
      quoteToken: preview.response.quoteToken,
    };
    const created = await apiRequest("/orders", { method: "POST", body, cookie });
    assert(created.status === 201, `预置真实订单应返回 201，实际 ${created.status}`);
    const orderNo = created.data.orderNo;
    check(scenario, "preparedOrder", { orderNo });

    // 用浏览器当前 Cookie 注销同一服务端会话：浏览器仍持旧 Cookie，下一次真实 POST 会得到 401。
    const invalidated = await apiRequest("/auth/logout", { method: "POST", cookie });
    assert(invalidated.status === 204, "注销浏览器会话应返回 204");
    const meBeforeSubmit = await apiRequest("/auth/me", { cookie });
    assert(meBeforeSubmit.status === 401, `旧 Cookie 应已失效，实际 ${meBeforeSubmit.status}`);

    await installFetchRecorder(page);
    await submitCheckout(page);
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
    const unauthorized = await waitFetchOrderRecord(
      page,
      key,
      (record) => record.status === 401,
      "真实 401 响应",
    );
    assert(unauthorized, "应收到服务端真实 401");
    const record401 = await pendingRecord(page, userA.id, key);
    assert(record401, "401 后应保留待确认记录");
    const resumeMarker = await storageMarker(page, `luomu.checkout.resume.${key}`);
    assert(resumeMarker, "401 后应写入恢复标记");
    check(scenario, "afterReal401", {
      status: unauthorized.status,
      record: { buyerRemark: record401.payload.buyerRemark ?? null, lastError: record401.lastError },
      resumeMarker,
      url: page.url(),
    });

    const loginLink = page.locator('.lm-recovery-actions a:has-text("重新登录并继续查询")');
    await loginLink.waitFor({ state: "visible", timeout: 15_000 });
    await loginLink.click();
    await page.waitForURL((url) => url.pathname === "/login");
    await page.locator('input[name="email"]').fill(userA.email);
    await page.locator('input[name="password"]').fill(password);
    const postsBeforeLogin = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    await page.locator('.lm-auth-form button.lm-btn.primary').click();
    await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 25_000 });
    const postsAfterLogin = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    const getLookups = bucket.requests.filter(
      (entry) =>
        entry.path === `/api/orders/submissions/${key}` && entry.method === "GET",
    ).length;
    assert(
      postsAfterLogin === postsBeforeLogin,
      `登录回跳恢复只应发 GET，实际新增 ${postsAfterLogin - postsBeforeLogin} 次 POST`,
    );
    assert((await pendingRecord(page, userA.id, key)) === null, "恢复成功后应清除待确认记录");
    check(scenario, "recoveredAfterRelogin", {
      orderNo,
      url: page.url(),
      postsBeforeLogin,
      postsAfterLogin,
      getLookups,
      recordCleared: true,
    });
    await page.screenshot({ path: join(outDir, "p1-2-real-401-recovered-order.png"), fullPage: true });
  });

  // ---- 第七轮：下单/查单成功后的购物袋刷新与会话隔离 ----
  await runScenario("P1-cart-late-401-b", "下单成功触发的购物袋刷新，旧会话 401 不得注销账户 B", async (scenario) => {
    const startedAt = Date.now();
    const key = `qa7-cart-b-${stamp}-${randomUUID()}`;
    const sku = skus.cartLate401B;
    await openDirectCheckoutForCartRace(page, sku.id, key, userA.id);
    // 页面加载时的购物袋刷新已落定，这里登记的门只会捕获下单成功后的刷新。
    const cartGate = holdResponse(network.cartQueue);
    await installFetchRecorder(page);
    await installSignoutRecorder(page);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 25_000 });
    const orderNo = page.url().split("/").pop();
    await cartGate.ready;
    const meBeforeSwitch = await pageUser(page);
    assert(meBeforeSwitch.status === 200 && meBeforeSwitch.data.id === userA.id, "下单后 /auth/me 应为账户 A");
    const postsBeforeSwitch = orderPostCount();
    check(scenario, "delayedCartRequest", {
      method: "GET",
      path: "/api/cart",
      trigger: "normal-order-success",
      heldAt: new Date(cartGate.job.heldAt).toISOString(),
      heldOnPath: new URL(page.url()).pathname,
      orderNo,
      note: "本轮延迟的是购物袋 GET /api/cart 的 401，不是第六轮的下单 POST /api/orders 401",
    });

    const switched = await switchAccount(page, userA, userB);
    await waitFor(async () => (await cartBadgeCount(page)) === 1, "账户 B 自己的购物袋刷新完成", 20_000);
    check(scenario, "accountSwitch", {
      ...switched,
      header: await page.locator(".lm-user-chip").innerText(),
      cartBadge: await cartBadgeCount(page),
    });

    await cartGate.release({
      type: "fulfill",
      response: {
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: "AUTH_REQUIRED", error: "QA7 模拟旧会话购物袋 401" }),
      },
    });
    const late = await waitFetchCartRecord(page, (record) => record.status === 401, "账户 B 页面收到旧购物袋 401");
    await wait(800);
    const signouts = await signoutEvents(page);
    const meAfter = await pageUser(page);
    assert(meAfter.status === 200 && meAfter.data.id === userB.id, "迟到购物袋 401 不得影响 B 的会话");
    assert(
      (await page.locator(".lm-user-chip").innerText()).includes(userB.nickname),
      "页头仍应显示账户 B",
    );
    assert(signouts.length === 0, `迟到购物袋 401 不得派发全局退出，实际 ${signouts.length} 次`);
    assert((await cartBadgeCount(page)) === 1, "迟到购物袋 401 不得改动 B 的角标");
    assert(
      new URL(page.url()).pathname === "/",
      `旧 401 不得把账户 B 推到登录页，实际 ${page.url()}`,
    );

    await goToOrders(page);
    await page.waitForURL((url) => url.pathname === "/orders", { timeout: 15_000 });
    await page.locator("h1:has-text('我的订单')").waitFor({ state: "visible", timeout: 20_000 });
    const ordersResponse = await page.evaluate(async () => {
      const response = await fetch("/api/orders");
      return { status: response.status, data: await response.json().catch(() => null) };
    });
    assert(ordersResponse.status === 200, `受保护的订单页应返回 200，实际 ${ordersResponse.status}`);
    const postsAfterRelease = orderPostCount();
    assert(postsAfterRelease === postsBeforeSwitch, "迟到购物袋 401 后的页面访问不得产生新的下单 POST");
    check(scenario, "afterLateCart401", {
      lateClientResponse: late,
      releasedAt: new Date(cartGate.job.releasedAt).toISOString(),
      header: await page.locator(".lm-user-chip").innerText(),
      me: { status: meAfter.status, id: meAfter.data.id },
      protectedOrdersPage: { url: page.url(), status: ordersResponse.status },
      cartBadge: await cartBadgeCount(page),
      signoutEvents: signouts,
      orderPostsAfterRelease: postsAfterRelease - postsBeforeSwitch,
      requestSequence: apiTimeline(startedAt),
    });
    await page.screenshot({ path: join(outDir, "p1-cart-late-401-b-keeps-b.png"), fullPage: true });
    await logoutViaUi(page);
    await loginViaUi(page, userA);
  });

  await runScenario("P1-cart-late-401-relogin", "同一账户退出再登录，旧购物袋 401 不影响新会话", async (scenario) => {
    const key = `qa7-cart-a-${stamp}-${randomUUID()}`;
    const sku = skus.cartLate401Relogin;
    await openDirectCheckoutForCartRace(page, sku.id, key, userA.id);
    // 页面加载时的购物袋刷新已落定，这里登记的门只会捕获下单成功后的刷新。
    const cartGate = holdResponse(network.cartQueue);
    await installFetchRecorder(page);
    await installSignoutRecorder(page);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 25_000 });
    const orderNo = page.url().split("/").pop();
    await cartGate.ready;
    check(scenario, "delayedCartRequest", {
      method: "GET",
      path: "/api/cart",
      trigger: "normal-order-success",
      heldAt: new Date(cartGate.job.heldAt).toISOString(),
      heldOnPath: new URL(page.url()).pathname,
      orderNo,
      note: "同一账户退出再登录前的迟到购物袋 GET 401",
    });

    // 记录本次场景已经出现的购物袋响应，登录限流重试不会打断这里的等待。
    const cartsBeforeRelogin = (await fetchCartRecords(page)).length;
    await logoutViaUi(page);
    await loginViaHeader(page, userA);
    await waitFor(
      async () =>
        (await fetchCartRecords(page))
          .slice(cartsBeforeRelogin)
          .some((record) => record.status === 200),
      "重新登录后的购物袋刷新完成",
      130_000,
    );
    const meAfterLogin = await pageUser(page);
    assert(meAfterLogin.status === 200 && meAfterLogin.data.id === userA.id, "重新登录后 /auth/me 应为账户 A");
    const newSessionCart = (await fetchCartRecords(page)).slice(cartsBeforeRelogin).find(
      (record) => record.status === 200,
    );
    check(scenario, "relogin", {
      me: { status: meAfterLogin.status, id: meAfterLogin.data.id },
      header: await page.locator(".lm-user-chip").innerText(),
      newSessionCartStatus: newSessionCart?.status,
    });

    await cartGate.release({
      type: "fulfill",
      response: {
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: "AUTH_REQUIRED", error: "QA7 模拟上一会话购物袋 401" }),
      },
    });
    const late = await waitFetchCartRecord(page, (record) => record.status === 401, "新会话页面收到旧购物袋 401");
    await wait(800);
    const signouts = await signoutEvents(page);
    const meAfter = await pageUser(page);
    assert(meAfter.status === 200 && meAfter.data.id === userA.id, "旧购物袋 401 不得注销新会话");
    assert(
      (await page.locator(".lm-user-chip").innerText()).includes(userA.nickname),
      "页头应仍显示账户 A",
    );
    assert(signouts.length === 0, `旧购物袋 401 不得派发全局退出，实际 ${signouts.length} 次`);
    assert(new URL(page.url()).pathname === "/", "旧购物袋 401 不得触发额外跳转");
    await goToOrders(page);
    await page.waitForURL((url) => url.pathname === "/orders", { timeout: 15_000 });
    await page.locator("h1:has-text('我的订单')").waitFor({ state: "visible", timeout: 20_000 });
    const ordersResponse = await page.evaluate(async () => {
      const response = await fetch("/api/orders");
      return { status: response.status };
    });
    assert(ordersResponse.status === 200, `受保护的订单页应返回 200，实际 ${ordersResponse.status}`);
    check(scenario, "afterOldCart401", {
      lateClientResponse: late,
      releasedAt: new Date(cartGate.job.releasedAt).toISOString(),
      header: await page.locator(".lm-user-chip").innerText(),
      me: { status: meAfter.status, id: meAfter.data.id },
      protectedOrdersPage: { url: page.url(), status: ordersResponse.status },
      signoutEvents: signouts,
      orderPostsAfterRelease: orderPostCount(),
    });
    await page.screenshot({
      path: join(outDir, "p1-cart-late-401-relogin-stays-logged-in.png"),
      fullPage: true,
    });
  });

  await runScenario("P1-cart-late-401-query", "查询原单成功触发的购物袋刷新，旧会话 401 不得注销账户 B", async (scenario) => {
    const startedAt = Date.now();
    const key = `qa7-cart-query-${stamp}-${randomUUID()}`;
    const sku = skus.cartQuery401;
    const first = holdResponse(network.orderQueue);
    await openDirectCheckout(page, sku.id, key, userA.id);
    await installFetchRecorder(page);
    await installSignoutRecorder(page);
    await submitCheckout(page);
    await first.ready;
    // 页面这次提交以网络中断结束，留下待确认记录与只读恢复入口。
    await first.release({ type: "abort" });
    const aborted = await waitFetchOrderRecord(
      page,
      key,
      (record) => Boolean(record.error),
      "页面提交以网络中断结束",
    );
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
    check(scenario, "abortedSubmit", { error: aborted.error, url: page.url() });

    // 同标识、同报价在服务端创建真实订单；页面的只读查询会找到它并触发购物袋刷新。
    const preview = await waitFor(
      () => bucket.previews.find((item) => item.request?.skuId === sku.id && item.response?.quoteToken),
      "本次试算凭据",
      20_000,
    );
    const cookie = await browserCookie(context);
    const created = await apiRequest("/orders", {
      method: "POST",
      cookie,
      body: {
        skuId: sku.id,
        quantity: 1,
        addressId: preview.request.addressId,
        submissionKey: key,
        quoteToken: preview.response.quoteToken,
      },
    });
    assert(created.status === 201, `独立创建真实订单应返回 201，实际 ${created.status}`);
    const orderNo = created.data.orderNo;

    const cartGate = holdResponse(network.cartQueue);
    const postsBeforeQuery = orderPostCount();
    await queryAction(page);
    await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 20_000 });
    await cartGate.ready;
    assert(orderPostCount() === postsBeforeQuery, "只读查询打开原单不得补发下单 POST");
    check(scenario, "delayedCartRequest", {
      method: "GET",
      path: "/api/cart",
      trigger: "order-lookup-success",
      heldAt: new Date(cartGate.job.heldAt).toISOString(),
      heldOnPath: new URL(page.url()).pathname,
      orderNo,
      note: "查询原单成功触发的迟到购物袋 GET 401（区别于下单 POST 401）",
    });

    const switched = await switchAccount(page, userA, userB);
    await waitFor(async () => (await cartBadgeCount(page)) === 1, "账户 B 自己的购物袋刷新完成", 20_000);
    check(scenario, "accountSwitch", {
      ...switched,
      header: await page.locator(".lm-user-chip").innerText(),
      cartBadge: await cartBadgeCount(page),
    });

    await cartGate.release({
      type: "fulfill",
      response: {
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: "AUTH_REQUIRED", error: "QA7 模拟查询后旧会话购物袋 401" }),
      },
    });
    const late = await waitFetchCartRecord(page, (record) => record.status === 401, "账户 B 页面收到查询触发的旧购物袋 401");
    await wait(800);
    const signouts = await signoutEvents(page);
    const meAfter = await pageUser(page);
    assert(meAfter.status === 200 && meAfter.data.id === userB.id, "查询触发的旧 401 不得影响 B 的会话");
    assert((await page.locator(".lm-user-chip").innerText()).includes(userB.nickname), "页头仍应显示账户 B");
    assert(signouts.length === 0, `查询触发的旧 401 不得派发全局退出，实际 ${signouts.length} 次`);
    assert((await cartBadgeCount(page)) === 1, "查询触发的旧 401 不得改动 B 的角标");
    assert(
      new URL(page.url()).pathname === "/",
      `查询触发的旧 401 不得把账户 B 推到登录页，实际 ${page.url()}`,
    );
    await goToOrders(page);
    await page.waitForURL((url) => url.pathname === "/orders", { timeout: 15_000 });
    await page.locator("h1:has-text('我的订单')").waitFor({ state: "visible", timeout: 20_000 });
    const ordersResponse = await page.evaluate(async () => {
      const response = await fetch("/api/orders");
      return { status: response.status };
    });
    assert(ordersResponse.status === 200, `受保护的订单页应返回 200，实际 ${ordersResponse.status}`);
    check(scenario, "afterLateCart401", {
      lateClientResponse: late,
      releasedAt: new Date(cartGate.job.releasedAt).toISOString(),
      header: await page.locator(".lm-user-chip").innerText(),
      me: { status: meAfter.status, id: meAfter.data.id },
      protectedOrdersPage: { url: page.url(), status: ordersResponse.status },
      signoutEvents: signouts,
      orderPostsAfterQuery: orderPostCount() - postsBeforeQuery,
      requestSequence: apiTimeline(startedAt),
    });
    await page.screenshot({ path: join(outDir, "p1-cart-query-late-401-keeps-b.png"), fullPage: true });
    await logoutViaUi(page);
    await loginViaUi(page, userA);
  });

  await runScenario("P1-cart-late-200", "迟到的旧购物袋 200 不得覆盖当前账户的角标", async (scenario) => {
    const key = `qa7-cart-200-${stamp}-${randomUUID()}`;
    const sku = skus.cartLate200;
    // 账户 A 的购物袋 3 件，账户 B 的 1 件（夹具）；数量不同才能区分旧响应是否被应用。
    await addCartItem(userA.cookie, skus.cartBadge.id, 3);
    await openDirectCheckoutForCartRace(page, sku.id, key, userA.id);
    // 页面加载时的购物袋刷新已落定，这里登记的门只会捕获下单成功后的刷新。
    const cartGate = holdResponse(network.cartQueue);
    await installFetchRecorder(page);
    await installSignoutRecorder(page);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 25_000 });
    const orderNo = page.url().split("/").pop();
    await cartGate.ready;
    const staleCart = await apiRequest("/cart", { cookie: userA.cookie });
    assert(staleCart.status === 200, `读取账户 A 购物袋应返回 200，实际 ${staleCart.status}`);
    const staleTotal = staleCart.data.items.reduce((total, item) => total + item.quantity, 0);
    assert(staleTotal === 3, `账户 A 购物袋应为 3 件，实际 ${staleTotal}`);
    check(scenario, "delayedCartRequest", {
      method: "GET",
      path: "/api/cart",
      trigger: "normal-order-success",
      heldAt: new Date(cartGate.job.heldAt).toISOString(),
      heldOnPath: new URL(page.url()).pathname,
      orderNo,
      staleTotal,
    });

    const switched = await switchAccount(page, userA, userB);
    await waitFor(async () => (await cartBadgeCount(page)) === 1, "账户 B 自己的购物袋刷新完成", 20_000);
    check(scenario, "accountSwitch", {
      ...switched,
      header: await page.locator(".lm-user-chip").innerText(),
      cartBadge: await cartBadgeCount(page),
    });

    await cartGate.release({
      type: "fulfill",
      response: { status: 200, contentType: "application/json", body: JSON.stringify(staleCart.data) },
    });
    const late = await waitFetchCartRecord(page, (record) => {
      if (record.status !== 200) return false;
      try {
        const total = JSON.parse(record.text).items.reduce((sum, item) => sum + item.quantity, 0);
        return total === 3;
      } catch {
        return false;
      }
    }, "账户 B 页面收到旧购物袋 200");
    await wait(800);
    const badgeAfter = await cartBadgeCount(page);
    const meAfter = await pageUser(page);
    const signouts = await signoutEvents(page);
    assert(badgeAfter === 1, `旧 200 不得覆盖 B 的角标，实际 ${badgeAfter}`);
    assert(meAfter.status === 200 && meAfter.data.id === userB.id, "旧 200 不得影响 B 的会话");
    assert(signouts.length === 0, "旧 200 不得派发退出事件");
    check(scenario, "afterLateCart200", {
      lateClientResponse: late,
      releasedAt: new Date(cartGate.job.releasedAt).toISOString(),
      header: await page.locator(".lm-user-chip").innerText(),
      me: { status: meAfter.status, id: meAfter.data.id },
      cartBadge: badgeAfter,
      signoutEvents: signouts,
      orderPostsAfterRelease: orderPostCount(),
    });
    await page.screenshot({ path: join(outDir, "p1-cart-late-200-keeps-b-badge.png"), fullPage: true });
    // 清理账户 A 的 3 件夹具，避免影响后续购物袋结算用例。
    await rows("DELETE FROM lm_cart_items WHERE user_id = ? AND sku_id = ?", [userA.id, skus.cartBadge.id]);
    await logoutViaUi(page);
    await loginViaUi(page, userA);
  });

  await runScenario("P1-cart-real-401", "当前会话真实购物袋 401 仍走登录失效并可重新登录", async (scenario) => {
    const key = `qa7-cart-real-${stamp}-${randomUUID()}`;
    const sku = skus.cartReal401;
    const postsBeforeSubmit = orderPostCount();
    await openDirectCheckoutForCartRace(page, sku.id, key, userA.id);
    // 页面加载时的购物袋刷新已落定，这里登记的门只会捕获下单成功后的刷新。
    const cartGate = holdResponse(network.cartQueue);
    await installFetchRecorder(page);
    await installSignoutRecorder(page);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 25_000 });
    const orderNo = page.url().split("/").pop();
    await cartGate.ready;
    // 服务端真实注销浏览器当前 Cookie 的会话，再放行购物袋请求 → 真实 401 AUTH_REQUIRED。
    await cartGate.release({ type: "server-logout-then-continue" });
    const unauthorized = await waitFetchCartRecord(
      page,
      (record) => record.status === 401,
      "当前会话真实购物袋 401",
    );
    assert(cartGate.job.logoutStatus === 204, `服务端注销应返回 204，实际 ${cartGate.job.logoutStatus}`);
    await waitFor(async () => (await signoutEvents(page)).length >= 1, "真实 401 触发登录失效", 15_000);
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 15_000 });
    const redirect = new URL(page.url()).searchParams.get("redirect");
    assert(redirect === `/orders/${orderNo}`, `重新登录回跳应指回原订单，实际 ${redirect}`);
    const postsBeforeLogin = orderPostCount();
    assert(postsBeforeLogin === postsBeforeSubmit + 1, "下单成功应恰好产生 1 次 POST /api/orders");
    check(scenario, "realSession401", {
      lateClientResponse: unauthorized,
      status: unauthorized.status,
      loginRedirect: redirect,
      signoutEvents: await signoutEvents(page),
      url: page.url(),
    });

    await submitLogin(page, userA);
    await page.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 25_000 });
    const meAfter = await pageUser(page);
    assert(meAfter.status === 200 && meAfter.data.id === userA.id, "重新登录后 /auth/me 应为账户 A");
    assert(
      (await page.locator(".lm-user-chip").innerText()).includes(userA.nickname),
      "重新登录后页头应显示账户 A",
    );
    assert(orderPostCount() === postsBeforeLogin, "重新登录恢复不得补发下单 POST");
    check(scenario, "afterRelogin", {
      url: page.url(),
      header: await page.locator(".lm-user-chip").innerText(),
      me: { status: meAfter.status, id: meAfter.data.id },
      signoutEvents: await signoutEvents(page),
      orderPostsDuringRelogin: orderPostCount() - postsBeforeLogin,
    });
    await page.screenshot({ path: join(outDir, "p1-cart-real-401-relogin.png"), fullPage: true });
  });

  for (const variant of [
    { id: "P1-cart-network", name: "cartNetwork", file: "network", label: "网络失败", release: { type: "abort" }, expect: (record) => Boolean(record.error) },
    {
      id: "P1-cart-5xx",
      name: "cart5xx",
      file: "5xx",
      label: "5xx",
      release: {
        type: "fulfill",
        response: {
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ code: "INTERNAL_ERROR", error: "QA7 模拟购物袋 5xx" }),
        },
      },
      expect: (record) => record.status === 503,
    },
  ]) {
    await runScenario(variant.id, `购物袋刷新遇到${variant.label}不得注销当前账户`, async (scenario) => {
      const key = `qa7-cart-${variant.name}-${stamp}-${randomUUID()}`;
      const sku = skus[variant.name];
      const postsBefore = orderPostCount();
      await openDirectCheckoutForCartRace(page, sku.id, key, userA.id);
      // 页面加载时的购物袋刷新已落定，这里登记的门只会捕获下单成功后的刷新。
      const cartGate = holdResponse(network.cartQueue);
      await installFetchRecorder(page);
      await installSignoutRecorder(page);
      await submitCheckout(page);
      await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 25_000 });
      const orderNo = page.url().split("/").pop();
      await cartGate.ready;
      await cartGate.release(variant.release);
      const late = await waitFetchCartRecord(
        page,
        variant.expect,
        `账户 A 页面收到购物袋${variant.label}`,
      );
      await wait(800);
      const signouts = await signoutEvents(page);
      const meAfter = await pageUser(page);
      assert(signouts.length === 0, `购物袋${variant.label}不得派发全局退出，实际 ${signouts.length} 次`);
      assert(meAfter.status === 200 && meAfter.data.id === userA.id, `购物袋${variant.label}不得注销账户 A`);
      assert(
        (await page.locator(".lm-user-chip").innerText()).includes(userA.nickname),
        "页头仍应显示账户 A",
      );
      assert(new URL(page.url()).pathname === `/orders/${orderNo}`, "购物袋刷新失败不得离开订单页");
      assert(orderPostCount() === postsBefore + 1, "本场景应只有一次下单 POST");
      await goToOrders(page);
      await page.waitForURL((url) => url.pathname === "/orders", { timeout: 15_000 });
      await page.locator("h1:has-text('我的订单')").waitFor({ state: "visible", timeout: 20_000 });
      const ordersResponse = await page.evaluate(async () => {
        const response = await fetch("/api/orders");
        return { status: response.status };
      });
      assert(ordersResponse.status === 200, `受保护的订单页应返回 200，实际 ${ordersResponse.status}`);
      check(scenario, "afterTransientCartError", {
        lateClientResponse: late,
        releasedAt: new Date(cartGate.job.releasedAt).toISOString(),
        header: await page.locator(".lm-user-chip").innerText(),
        me: { status: meAfter.status, id: meAfter.data.id },
        protectedOrdersPage: { url: page.url(), status: ordersResponse.status },
        signoutEvents: signouts,
        orderPostsDuringScenario: orderPostCount() - postsBefore,
      });
      await page.screenshot({
        path: join(outDir, `p1-cart-${variant.file}-ignored.png`),
        fullPage: true,
      });
    });
  }

  await runScenario("P1-legacy-record", "无 attemptId 的旧恢复记录仍可读取并只读查询", async (scenario) => {
    const key = `qa7-legacy-${stamp}-${randomUUID()}`;
    const sku = skus.legacyRecord;
    const legacyName = `luomu.checkout.submission.${key}`;
    const session = await pageUser(page).catch(() => ({ status: 0 }));
    if (session.status !== 200 || session.data?.id !== userA.id) await loginViaUi(page, userA);
    const postsBeforeQuery = orderPostCount();
    // 第三轮格式：没有 attemptId、没有快照，键也不带账户 ID；本轮不得因此读不到或误删。
    await page.evaluate(
      ([name, submissionKey, owner, skuId, addressId, lastError]) => {
        sessionStorage.setItem(
          name,
          JSON.stringify({
            key: submissionKey,
            userId: owner,
            payload: { kind: "direct", skuId, quantity: 1, addressId },
            createdAt: new Date().toISOString(),
            lastError,
          }),
        );
      },
      [
        legacyName,
        key,
        userA.id,
        sku.id,
        userA.address.id,
        "QA7 旧版本记录：上次提交没有收到可确认的响应。",
      ],
    );
    await page.goto(
      `${WEB}/checkout?skuId=${encodeURIComponent(sku.id)}&quantity=1&submission=${encodeURIComponent(key)}`,
    );
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
    const legacyRecord = await page.evaluate(
      (name) => JSON.parse(sessionStorage.getItem(name)),
      legacyName,
    );
    assert(legacyRecord, "旧记录应写入 sessionStorage 供页面读取");
    assert(!("attemptId" in legacyRecord), "夹具必须是没有任何 attemptId 的旧记录");
    const summary = page.locator(".lm-recovery-summary-box");
    await summary.waitFor({ state: "visible", timeout: 15_000 });
    await summary.locator("summary").click();
    const summaryText = await summary.innerText();
    // 第二轮把面向顾客的「SKU」改成「商品编号」，旧记录仍要显示原提交的规格编号与件数。
    const showsSku =
      summaryText.includes(`商品编号 ${sku.id}`) || summaryText.includes(`SKU ${sku.id}`);
    assert(showsSku, "旧记录应显示原提交的规格编号与件数");
    assert(/1 件/.test(summaryText), "旧记录应显示原提交的件数");
    assert(summaryText.includes(String(userA.address.id)), "旧记录应显示原收货地址编号");
    check(scenario, "legacyRecord", {
      key,
      name: legacyName,
      hasAttemptId: false,
      summaryIncludesSku: showsSku,
      summaryIncludesAddressId: summaryText.includes(String(userA.address.id)),
      url: page.url(),
    });

    await queryAction(page);
    await waitFor(
      async () => (await page.locator(".lm-recovery-card").innerText()).includes("暂未查到订单"),
      "旧记录的只读查询返回无记录",
      20_000,
    );
    assert(orderPostCount() === postsBeforeQuery, "旧记录的只读查询不得补发下单 POST");
    await page.reload();
    await page.locator(".lm-recovery-card").waitFor({ state: "visible", timeout: 20_000 });
    const legacyAfterReload = await page.evaluate(
      (name) => sessionStorage.getItem(name),
      legacyName,
    );
    assert(legacyAfterReload, "刷新后旧记录仍应保留");
    const summaryAfterReload = page.locator(".lm-recovery-summary-box");
    await summaryAfterReload.waitFor({ state: "visible", timeout: 15_000 });
    await summaryAfterReload.locator("summary").click();
    const reloadText = await summaryAfterReload.innerText();
    const reloadShowsSku =
      reloadText.includes(`商品编号 ${sku.id}`) || reloadText.includes(`SKU ${sku.id}`);
    assert(reloadShowsSku, "刷新后旧记录仍应可读取");
    check(scenario, "afterReload", {
      recordStillThere: true,
      url: page.url(),
      summaryIncludesSku: reloadShowsSku,
      orderPostsDuringQuery: orderPostCount() - postsBeforeQuery,
    });
    await page.screenshot({ path: join(outDir, "p1-legacy-record.png"), fullPage: true });
  });

  // ---- 第五轮回归 + 常规购买 ----
  await runScenario("R5-quote-change", "当前报价变化后必须重新确认并再次提交", async (scenario) => {
    const key = `qa6-quote-${stamp}-${randomUUID()}`;
    const sku = skus.quoteChange;
    await openDirectCheckout(page, sku.id, key, userA.id);
    const before = await skuState(sku.id);
    await rows(
      "UPDATE lm_product_skus SET spec_summary = '墨黑 · 胡桃木', spec_json = ? WHERE id = ?",
      [JSON.stringify({ 颜色: "墨黑", 材质: "胡桃木" }), sku.id],
    );
    const postsBefore = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    await submitCheckout(page);
    const conflict = await waitFor(
      () =>
        bucket.responses.find(
          (entry) =>
            entry.path === "/api/orders" &&
            entry.method === "POST" &&
            entry.body?.submissionKey === key &&
            entry.status === 409,
        ),
      "当前报价 409",
      20_000,
    );
    assert(conflict.data?.code === "QUOTE_CHANGED", `应为 QUOTE_CHANGED，实际 ${conflict.data?.code}`);
    const unchanged = await skuState(sku.id);
    assert(unchanged.stock === before.stock, "失败尝试不得扣库存");
    assert((await businessByKey(userA.id, key)).order === null, "失败尝试不得创建订单");
    await waitFor(
      async () => {
        const text = await page.locator(".lm-checkout-items").innerText().catch(() => "");
        return text.includes("墨黑") && (await visibleSubmit(page).isEnabled());
      },
      "最新规格与可提交状态",
      25_000,
    );
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 20_000 });
    const orderNo = page.url().split("/").pop();
    const order = await businessByKey(userA.id, key);
    const [item] = await rows(
      "SELECT spec_summary AS spec FROM lm_order_items WHERE order_id = ?",
      [order.order.id],
    );
    const after = await skuState(sku.id);
    const postsAfter = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    assert(item.spec === "墨黑 · 胡桃木", `订单应保存新规格，实际 ${item.spec}`);
    assert(after.stock === before.stock - 1, "成功提交只应扣 1 件库存");
    check(scenario, "quoteChange", {
      key,
      firstStatus: conflict.status,
      firstCode: conflict.data.code,
      stockBefore: before.stock,
      stockAfterFailure: unchanged.stock,
      stockAfterSuccess: after.stock,
      orderNo,
      orderSpec: item.spec,
      orderPostsBefore: postsBefore,
      orderPostsAfter: postsAfter,
      orderPostsDuring: postsAfter - postsBefore,
    });
  });

  await runScenario("R5-address-drift", "地址列表与报价正文不一致时先确认再下单", async (scenario) => {
    const key = `qa6-address-${stamp}-${randomUUID()}`;
    const sku = skus.addressDrift;
    const original = {
      recipientName: "QA6 地址旧正文",
      phone: "00000000000",
      province: "测试省",
      city: "测试市",
      district: "测试区",
      detail: "QA6 虚构地址漂移旧正文 1 号",
      isDefault: false,
    };
    const created = await apiRequest("/addresses", {
      method: "POST",
      body: original,
      cookie: userA.cookie,
    });
    assert(created.status === 201, "创建漂移测试地址失败");
    const address = created.data;
    const updated = { ...original, recipientName: "QA6 地址新正文", detail: "QA6 虚构地址漂移新正文 2 号" };

    await openDirectCheckout(page, sku.id, key, userA.id);
    await page.locator(".lm-addr-option").first().waitFor({ state: "visible", timeout: 15_000 });
    await wait(500);
    let updatedInDb = false;
    // 地址列表已经拿到旧正文；下一次试算前修改同一地址，报价将返回新正文。
    network.previewHook = async () => {
      if (updatedInDb) return;
      await rows(
        "UPDATE lm_addresses SET recipient_name = ?, detail = ? WHERE id = ?",
        [updated.recipientName, updated.detail, address.id],
      );
      updatedInDb = true;
    };
    await page
      .locator(".lm-addr-option")
      .filter({ hasText: original.recipientName })
      .locator('input[type="radio"]')
      .check();
    await page.locator(".lm-addr-drift").first().waitFor({ state: "visible", timeout: 20_000 });
    const disabledBeforeAck = await visibleSubmit(page).isDisabled();
    const confirmation = await page.locator(".lm-confirm-box").innerText();
    assert(disabledBeforeAck, "地址正文漂移未确认时不得提交");
    assert(confirmation.includes(updated.detail), "确认区应显示报价中的新地址");
    check(scenario, "beforeAck", { disabledBeforeAck, confirmationIncludesNewAddress: true });

    await page.locator('button:has-text("我已核对最新收货信息")').first().click();
    await waitFor(() => visibleSubmit(page).isEnabled(), "核对后提交可用", 20_000);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 20_000 });
    const orderNo = page.url().split("/").pop();
    const order = await businessByKey(userA.id, key);
    const snapshot =
      typeof order.order.addressSnapshot === "string"
        ? JSON.parse(order.order.addressSnapshot)
        : order.order.addressSnapshot;
    assert(snapshot.recipientName === updated.recipientName, "订单快照应保存新收件人");
    assert(snapshot.detail === updated.detail, "订单快照应保存新详细地址");
    check(scenario, "order", {
      orderNo,
      snapshot: { recipientName: snapshot.recipientName, detail: snapshot.detail },
    });
    await page.screenshot({ path: join(outDir, "r5-address-drift-confirmed.png"), fullPage: true });
  });

  await runScenario("R5-storage-blocked", "禁用 sessionStorage 时仍可正常开始购买并提交", async (scenario) => {
    const blockedContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "zh-CN",
      baseURL: WEB,
    });
    await blockedContext.addInitScript(() => {
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw new DOMException("QA6 sessionStorage blocked", "SecurityError");
        },
      });
    });
    const blockedPage = await blockedContext.newPage();
    const blockedBucket = watchPage(blockedPage, {
      requests: [],
      responses: [],
      previews: [],
      failed: [],
      pageErrors: [],
      consoleErrors: [],
    });
    try {
      await loginViaUi(blockedPage, userA);
      await blockedPage.goto(`${WEB}/products/${skus.storageBlocked.productId}`);
      const buyNow = blockedPage.locator('button:has-text("立即购买"):visible').first();
      await buyNow.waitFor({ state: "visible", timeout: 20_000 });
      await waitFor(() => buyNow.isEnabled(), "立即购买可用", 20_000);
      await buyNow.click();
      await blockedPage.waitForURL((url) => url.pathname === "/checkout", { timeout: 20_000 });
      const key = new URL(blockedPage.url()).searchParams.get("submission");
      assert(key, "立即购买链接应携带 submissionKey");
      assert(
        (await blockedPage.locator(".lm-recovery-card").count()) === 0,
        "禁用存储时从立即购买进入仍应是新购买，而不是恢复页",
      );
      await checkoutReady(blockedPage);
      await submitCheckout(blockedPage);
      await blockedPage.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 20_000 });
      const orderNo = blockedPage.url().split("/").pop();
      check(scenario, "blockedStorage", {
        orderNo,
        key,
        recoveryVisible: 0,
        postStatuses: blockedBucket.responses
          .filter((entry) => entry.path === "/api/orders" && entry.method === "POST")
          .map((entry) => entry.status),
      });
      await blockedPage.screenshot({ path: join(outDir, "r5-storage-blocked-checkout.png"), fullPage: true });
    } finally {
      await blockedContext.close();
    }
  });

  await runScenario("R5-new-tab", "新标签页只凭原链接查询并打开已成立订单", async (scenario) => {
    let key = shared.old201Key;
    let orderNo = shared.old201OrderNo;
    let sku = skus.old201;
    if (!key || !orderNo) {
      // 单独运行本场景时也要有真实订单：通过 API 用同一账户创建。
      key = `qa6-newtab-${stamp}-${randomUUID()}`;
      sku = skus.newTab;
      const preview = await apiRequest("/orders/preview", {
        method: "POST",
        body: { skuId: sku.id, quantity: 1, addressId: userA.address.id },
        cookie: userA.cookie,
      });
      assert(preview.status === 200, `预置试算失败：${preview.status}`);
      const created = await apiRequest("/orders", {
        method: "POST",
        body: {
          skuId: sku.id,
          quantity: 1,
          addressId: userA.address.id,
          submissionKey: key,
          quoteToken: preview.data.quoteToken,
        },
        cookie: userA.cookie,
      });
      assert(created.status === 201, `预置订单失败：${created.status}`);
      orderNo = created.data.orderNo;
      shared.old201Key = key;
      shared.old201OrderNo = orderNo;
    }
    const tab = await context.newPage();
    const tabBucket = watchPage(tab, {
      requests: [],
      responses: [],
      previews: [],
      failed: [],
      pageErrors: [],
      consoleErrors: [],
    });
    try {
      await tab.goto(
        `${WEB}/checkout?skuId=${sku.id}&quantity=1&submission=${encodeURIComponent(key)}`,
      );
      await tab.waitForURL((url) => url.pathname === `/orders/${orderNo}`, { timeout: 25_000 });
      const posts = tabBucket.requests.filter(
        (entry) => entry.path === "/api/orders" && entry.method === "POST",
      );
      assert(posts.length === 0, "只读恢复不得补发 POST /api/orders");
      check(scenario, "newTab", {
        orderNo,
        url: tab.url(),
        orderPosts: posts.length,
        lookups: tabBucket.requests.filter(
          (entry) => entry.path === `/api/orders/submissions/${key}` && entry.method === "GET",
        ).length,
      });
    } finally {
      await tab.close();
    }
  });

  await runScenario("R6-buy-now", "正常立即购买创建订单", async (scenario) => {
    const postsBefore = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    await page.goto(`${WEB}/products/${skus.buyNow.productId}`);
    const buyNow = page.locator('button:has-text("立即购买"):visible').first();
    await buyNow.waitFor({ state: "visible", timeout: 20_000 });
    await waitFor(() => buyNow.isEnabled(), "立即购买可用", 20_000);
    await buyNow.click();
    await page.waitForURL((url) => url.pathname === "/checkout", { timeout: 20_000 });
    const key = new URL(page.url()).searchParams.get("submission");
    await checkoutReady(page);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 20_000 });
    const orderNo = page.url().split("/").pop();
    const business = await businessByKey(userA.id, key);
    const postsAfter = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    assert(business.order?.orderNo === orderNo, "立即购买应创建对应订单");
    check(scenario, "buyNow", { orderNo, key, orderPostsDuring: postsAfter - postsBefore });
  });

  await runScenario("R6-cart", "正常购物袋结算消费条目并创建订单", async (scenario) => {
    const postsBefore = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    const cookie = await browserCookie(context);
    await addCartItem(cookie, skus.normalCart.id, 1);
    await page.goto(WEB + "/cart");
    const checkoutButton = page.locator('button:has-text("去结算")').first();
    await checkoutButton.waitFor({ state: "visible", timeout: 20_000 });
    await waitFor(() => checkoutButton.isEnabled(), "购物袋去结算可用", 20_000);
    await checkoutButton.click();
    await page.waitForURL((url) => url.pathname === "/checkout" && url.searchParams.has("submission"));
    const key = new URL(page.url()).searchParams.get("submission");
    await checkoutReady(page);
    await submitCheckout(page);
    await page.waitForURL((url) => url.pathname.startsWith("/orders/"), { timeout: 20_000 });
    const orderNo = page.url().split("/").pop();
    const business = await businessByKey(userA.id, key);
    const postsAfter = bucket.requests.filter(
      (entry) => entry.path === "/api/orders" && entry.method === "POST",
    ).length;
    assert(business.order?.orderNo === orderNo, "购物袋结算应创建对应订单");
    assert((await cartCount(userA.id, skus.normalCart.id)) === 0, "购物袋条目应被消费");
    check(scenario, "cart", { orderNo, key, orderPostsDuring: postsAfter - postsBefore });
  });


  // ---- 五项修复：旧标签页跨账号保存与分类删除界面 ----
  await runScenario("P2-store-tabs-switch", "两个顾客标签页换号后，旧草稿被丢弃且不能写入新账号", async (scenario) => {
    const userA = await createTabUser("switch-a", `QA6 标签 A ${stamp}`);
    const userB = await createTabUser("switch-b", `QA6 标签 B ${stamp}`);
    const tokenA = await createSessionToken(userA.id);
    const cookieA = `lm_session=${tokenA}`;
    await addCartItem(cookieA, skus.cartBadge.id, 1);
    const favorite = await apiRequest(`/favorites/${productIds.buyNow}`, { method: "POST", cookie: cookieA });
    assert(favorite.status === 204, `预置 A 收藏失败：${favorite.status}`);
    const context = await tabContext();
    await setStoreCookie(context, tokenA);
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    try {
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === userA.nickname, "标签页 1 显示 A 资料");
      await waitFor(async () => (await cartBadgeCount(tab1)) === 1, "标签页 1 显示 A 的购物袋角标", 10_000);
      await tab1.locator('.acc-form input[name="nickname"]').fill("A 旧草稿不保存");

      await tab2.goto(WEB + "/", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab2.locator(".lm-user-chip").innerText().catch(() => "")).includes(userA.nickname), "标签页 2 初始为 A");
      await logoutViaUi(tab2);
      await loginViaHeader(tab2, userB);
      const meB = await tab2.evaluate(async () => {
        const response = await fetch("/api/auth/me");
        return { status: response.status, data: response.ok ? await response.json() : null };
      });
      assert(meB.status === 200 && meB.data?.id === userB.id, "标签页 2 应登录 B");

      // 标签页 1 收到身份变化通知后核对 /auth/me；退出通知可能让它短暂跳转登录页，换号后再回到个人中心。
      await waitFor(async () => {
        const path = new URL(tab1.url()).pathname;
        if (path === "/login") return true;
        const who = await tab1.locator(".acc-account-who").innerText().catch(() => "");
        return who.includes(userB.nickname);
      }, "标签页 1 响应换号通知", 20_000);
      if (new URL(tab1.url()).pathname !== "/account") {
        await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      }
      await waitFor(async () => (await tab1.locator(".acc-account-who").innerText().catch(() => "")).includes(userB.nickname), "标签页 1 刷新为 B 身份", 20_000);
      const formAfter = await tab1.locator('.acc-form input[name="nickname"]').inputValue();
      assert(formAfter === userB.nickname && formAfter !== "A 旧草稿不保存", `旧草稿应被丢弃并显示 B 资料，实际 ${formAfter}`);
      await waitFor(async () => (await cartBadgeCount(tab1)) === 0, "标签页 1 清理 A 的购物袋角标", 15_000);
      const whoAfter = await tab1.locator(".acc-account-who").innerText();
      assert(whoAfter.includes(userB.nickname), "标签页 1 应显示 B 昵称");

      // A/B 的资料都未被旧草稿改动；A 的收藏数据仍归属 A，B 的收藏页为空。
      assert.equal(await nicknameOf(userA.id), userA.nickname);
      assert.equal(await nicknameOf(userB.id), userB.nickname);
      await tab1.goto(WEB + "/account?tab=favorites", { waitUntil: "networkidle" });
      const favoritesText = await tab1.locator("body").innerText();
      assert(favoritesText.includes("还没有收藏商品"), "B 的收藏页不应显示 A 的收藏");
      const [favA] = await rows("SELECT COUNT(*) AS total FROM lm_favorites WHERE user_id = ?", [userA.id]);
      assert.equal(favA.total, 1, "A 的收藏不应被清理数据库记录");

      // 重新填写只能修改当前顾客 B。
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      const updatedNickname = `QA6 标签 B 已修改 ${stamp}`.slice(0, 80);
      await tab1.locator('.acc-form input[name="nickname"]').fill(updatedNickname);
      await tab1.locator('.acc-form button:has-text("保存资料")').click();
      await tab1.locator(".lm-feedback.notice").waitFor({ state: "visible", timeout: 15_000 });
      await waitFor(async () => (await nicknameOf(userB.id)) === updatedNickname, "B 昵称已保存", 15_000);
      assert.equal(await nicknameOf(userA.id), userA.nickname, "A 昵称保持不变");
      check(scenario, "switch", {
        userA: userA.id, userB: userB.id,
        tab1FormAfterSwitch: formAfter,
        tab1BadgeAfterSwitch: await cartBadgeCount(tab1),
        nicknameA: await nicknameOf(userA.id), nicknameB: await nicknameOf(userB.id),
        favoritesA: favA.total,
      });
      await tab1.screenshot({ path: join(outDir, "p2-store-tabs-switch.png"), fullPage: true });
    } finally {
      await context.close();
    }
  });

  await runScenario("P2-store-tabs-logout", "另一标签页只退出后，当前页旧草稿被丢弃且不能保存", async (scenario) => {
    const user = await createTabUser("logout", `QA6 标签退出 ${stamp}`);
    const token = await createSessionToken(user.id);
    const cookie = `lm_session=${token}`;
    await addCartItem(cookie, skus.cartBadge.id, 1);
    const context = await tabContext();
    await setStoreCookie(context, token);
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    try {
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === user.nickname, "标签页 1 打开资料表单");
      await tab1.locator('.acc-form input[name="nickname"]').fill("只退出旧草稿");
      await tab2.goto(WEB + "/", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab2.locator(".lm-user-chip").innerText().catch(() => "")).includes(user.nickname), "标签页 2 初始为当前顾客");
      await logoutViaUi(tab2);
      await waitFor(async () => {
        const expanded = await tab1.locator("button[aria-label='账户与订单']").count().catch(() => 0);
        const onLogin = new URL(tab1.url()).pathname === "/login";
        return onLogin || expanded === 1;
      }, "标签页 1 发现已退出", 20_000);
      const me = await tab1.evaluate(async () => {
        const response = await fetch("/api/auth/me");
        return response.status;
      });
      assert.equal(me, 401, "退出后共享 Cookie 的 /auth/me 应返回 401");
      const bodyText = await tab1.locator("body").innerText();
      assert(!bodyText.includes("只退出旧草稿"), "退出后不应保留旧表单草稿");
      assert.equal(await nicknameOf(user.id), user.nickname, "只退出不得改动顾客资料");
      const badge = await cartBadgeCount(tab1);
      assert(badge === 0, `退出后应清空旧购物袋角标，实际 ${badge}`);
      check(scenario, "logoutOnly", { meAfterLogout: me, badgeAfterLogout: badge, nicknameUnchanged: await nicknameOf(user.id) });
    } finally {
      await context.close();
    }
  });

  await runScenario("P2-store-tabs-same-account", "同一账号重复触发合并核对（进行中请求 + 至多一次补查），草稿保留", async (scenario) => {
    const user = await createTabUser("same", `QA6 标签同号 ${stamp}`);
    const token = await createSessionToken(user.id);
    const context = await tabContext();
    await setStoreCookie(context, token);
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    try {
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === user.nickname, "标签页 1 打开资料表单");
      await tab1.locator('.acc-form input[name="nickname"]').fill("同号未保存草稿");
      await tab2.goto(WEB + "/", { waitUntil: "networkidle" });
      await tab1.bringToFront();
      const authHits = [];
      const firstGate = deferred();
      let first = true;
      await tab1.route("**/api/auth/me", async (route) => {
        authHits.push(Date.now());
        if (first) {
          first = false;
          await firstGate.promise;
        }
        await route.continue();
      });
      await tab1.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => authHits.length >= 1, "重复触发产生身份核对", 15_000);
      await wait(150);
      assert.equal(authHits.length, 1, `同一轮重复触发应合并为一次 /auth/me，实际 ${authHits.length}`);
      // 旧核对尚未返回时收到多次通知：只排队一次补查，不能并发放大，也不能直接丢弃。
      await tab2.evaluate(() => {
        for (let index = 0; index < 3; index += 1) {
          const channel = new BroadcastChannel("luomu-store-session");
          channel.postMessage("identity-may-change");
          channel.close();
        }
      });
      await wait(250);
      assert.equal(authHits.length, 1, `进行中重复通知不得并发放大请求，实际 ${authHits.length}`);
      firstGate.resolve();
      await waitFor(() => authHits.length >= 2, "进行中通知触发一次补查", 15_000);
      await wait(400);
      assert.equal(authHits.length, 2, `进行中重复通知只合并为一次补查，实际 ${authHits.length}`);
      const draftValue = await tab1.locator('.acc-form input[name="nickname"]').inputValue();
      assert.equal(draftValue, "同号未保存草稿", "同一账号核对后应保留草稿");
      const who = await tab1.locator(".acc-account-who").innerText();
      assert(who.includes(user.nickname), "同一账号应仍显示原昵称");
      check(scenario, "sameAccount", { authMeRequests: authHits.length, draftValue, who });
      await tab1.unroute("**/api/auth/me");
    } finally {
      await context.close();
    }
  });

  await runScenario("P2-store-tabs-switch-while-checking", "身份核对响应延迟期间换号，旧响应返回后仍同步最新身份", async (scenario) => {
    const userA = await createTabUser("checking-a", `QA6 核对延迟 A ${stamp}`);
    const userB = await createTabUser("checking-b", `QA6 核对延迟 B ${stamp}`);
    const tokenA = await createSessionToken(userA.id);
    const tokenB = await createSessionToken(userB.id);
    const context = await tabContext();
    await setStoreCookie(context, tokenA);
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    try {
      await tab2.goto(WEB + "/", { waitUntil: "networkidle" });
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === userA.nickname, "标签页初始显示 A 资料");
      await tab1.locator('.acc-form input[name="nickname"]').fill("A 核对延迟期间的旧草稿");

      const held = deferred();
      const release = deferred();
      const authHits = [];
      let holdFirst = true;
      let capturedStatus;
      let capturedBody;
      await tab1.route("**/api/auth/me", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        authHits.push(Date.now());
        if (!holdFirst) return route.continue();
        holdFirst = false;
        // 模拟旧身份查询已由服务端按 A 处理，但响应在网络/页面侧迟迟未返回。
        const response = await route.fetch();
        capturedStatus = response.status();
        capturedBody = await response.text();
        held.resolve();
        await release.promise;
        await route.fulfill({ status: capturedStatus, headers: response.headers(), body: capturedBody });
      });

      await tab1.evaluate(() => window.dispatchEvent(new Event("focus")));
      await held.promise;
      assert.equal(capturedStatus, 200, "延迟前的旧身份查询应按 A 成功返回");
      assert.equal(JSON.parse(capturedBody).id, userA.id, "延迟前的旧身份查询响应应为 A");

      // 旧查询尚未返回时另一标签页已换成 B，并发出身份变化通知。
      await setStoreCookie(context, tokenB);
      await rows("DELETE FROM lm_user_sessions WHERE user_id = ?", [userA.id]);
      await tab2.evaluate(() => {
        const channel = new BroadcastChannel("luomu-store-session");
        channel.postMessage("identity-may-change");
        channel.close();
      });
      await wait(250);
      const whoWhileHeld = await tab1.locator(".acc-account-who").innerText().catch(() => "");
      assert(whoWhileHeld.includes(userA.nickname), "旧响应返回前页面仍显示 A");

      await release.resolve();
      await waitFor(async () => {
        const who = await tab1.locator(".acc-account-who").innerText().catch(() => "");
        return who.includes(userB.nickname);
      }, "延迟旧响应返回后页面同步为最新身份 B", 15_000);
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === userB.nickname, "换号后旧草稿被丢弃并显示 B 资料", 10_000);
      assert(authHits.length >= 2, `进行中收到换号通知后应再核对一次 /auth/me，实际 ${authHits.length} 次`);
      assert.equal(await nicknameOf(userA.id), userA.nickname, "A 资料未被修改");
      assert.equal(await nicknameOf(userB.id), userB.nickname, "B 资料未被修改");
      const formAfter = await tab1.locator('.acc-form input[name="nickname"]').inputValue();
      const whoAfter = await tab1.locator(".acc-account-who").innerText();
      check(scenario, "switchWhileChecking", {
        authMeRequests: authHits.length,
        whoWhileHeld,
        whoAfter,
        formAfter,
        capturedUserId: userA.id,
        currentUserId: userB.id,
      });
      await tab1.screenshot({ path: join(outDir, "p2-store-tabs-switch-while-checking.png"), fullPage: true });
      await tab1.unroute("**/api/auth/me");
    } finally {
      await context.close();
    }
  });

  for (const action of ["switch", "logout"]) {
    await runScenario(`P2-store-tabs-initial-${action}`, `首次身份查询返回前在另一标签页${action === "switch" ? "换号" : "退出"}，不显示旧身份`, async (scenario) => {
      const userA = await createTabUser(`initial-${action}-a`, `QA6 首次查询 A ${stamp}`);
      const userB = action === "switch" ? await createTabUser("initial-switch-b", `QA6 首次查询 B ${stamp}`) : null;
      const context = await tabContext();
      const releaseInitial = deferred();
      const releaseRecheck = deferred();
      try {
        await setStoreCookie(context, await createSessionToken(userA.id));
        const tab2 = await context.newPage();
        await tab2.goto(WEB + "/", { waitUntil: "networkidle" });
        const tab1 = await context.newPage();
        const authResponses = [];
        let authHits = 0;
        await tab1.route("**/api/auth/me", async (route) => {
          const request = ++authHits;
          if (request > 2) return route.continue();
          const response = await route.fetch();
          const body = await response.json();
          authResponses[request - 1] = { status: response.status(), userId: body.id };
          await (request === 1 ? releaseInitial : releaseRecheck).promise;
          await route.fulfill({ response });
        });
        await tab1.goto(WEB + "/account", { waitUntil: "domcontentloaded" });
        await waitFor(() => authResponses[0], "服务端已返回 A，首次响应等待交付", 10_000);
        assert.equal(authResponses[0].status, 200);
        assert.equal(authResponses[0].userId, userA.id);

        // 在第二个标签页完成真实退出/登录请求，再发送一批无身份数据的通知。
        const status = await tab2.evaluate(async (credentials) => {
          const logout = await fetch("/api/auth/logout", { method: "POST" });
          if (!logout.ok) return logout.status;
          if (!credentials) return logout.status;
          const login = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(credentials),
          });
          return login.status;
        }, userB ? { email: userB.email, password: userB.password } : null);
        assert.equal(status, userB ? 200 : 204, "另一标签页已切换共享会话");
        await tab1.evaluate(() => {
          const channel = new BroadcastChannel("luomu-store-session");
          window.qaInitialNotices = 0;
          channel.addEventListener("message", (event) => {
            if (event.data !== "identity-may-change") return;
            if (++window.qaInitialNotices === 3) channel.close();
          });
        });
        await tab2.evaluate(() => {
          const channel = new BroadcastChannel("luomu-store-session");
          for (let index = 0; index < 3; index += 1) channel.postMessage("identity-may-change");
          channel.close();
        });
        await tab1.waitForFunction(() => window.qaInitialNotices === 3);
        assert.equal(authHits, 1, "首次查询中重复通知不得并发发起查询");

        const form = tab1.locator('.acc-form input[name="nickname"]');
        releaseInitial.resolve();
        await waitFor(async () => authResponses[1] || (await form.count()) > 0, "首次旧响应已交付，等待补查或旧表单出现", 10_000);
        const formBeforeRecheck = (await form.count()) ? await form.inputValue() : null;
        check(scenario, "initialResponse", {
          responses: authResponses.slice(), authMeRequests: authHits, formBeforeRecheck,
        });
        assert.equal(formBeforeRecheck, null, "已收到通知的首次旧响应不得展示 A 的资料表单");
        assert.equal(new URL(tab1.url()).pathname, "/account", "等待补查时不应提前跳到登录页");
        assert.equal(authResponses[1]?.status, userB ? 200 : 401, "补查应得到当前会话状态");
        assert.equal(authResponses[1]?.userId, userB?.id, "补查应得到当前顾客 ID");
        releaseRecheck.resolve();

        if (userB) {
          await form.waitFor({ state: "visible" });
          assert.equal(await form.inputValue(), userB.nickname, "最终只展示 B 的资料表单");
        } else {
          await tab1.waitForURL((url) => url.pathname === "/login");
          assert.equal(await form.count(), 0, "退出后不得展示 A 的资料表单");
          assert.equal(await tab1.locator(".lm-user-chip").count(), 0, "退出后不得展示旧顾客");
        }
        await tab1.waitForLoadState("networkidle");
        assert.equal(authHits, 2, "三次通知只触发一次串行补查");
        check(scenario, "settled", { path: new URL(tab1.url()).pathname, authMeRequests: authHits });
      } finally {
        releaseInitial.resolve();
        releaseRecheck.resolve();
        await context.close();
      }
    });
  }

  await runScenario("P2-store-tabs-no-notice", "未收到通知直接提交旧表单返回 409 并刷新身份，旧内容不自动重发", async (scenario) => {
    const userA = await createTabUser("no-notice-a", `QA6 无通知 A ${stamp}`);
    const userB = await createTabUser("no-notice-b", `QA6 无通知 B ${stamp}`);
    const tokenA = await createSessionToken(userA.id);
    const context = await tabContext();
    await setStoreCookie(context, tokenA);
    const tab1 = await context.newPage();
    try {
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === userA.nickname, "标签页显示 A 资料");
      await tab1.locator('.acc-form input[name="nickname"]').fill("A 未收到通知的旧草稿");
      const tokenB = await createSessionToken(userB.id);
      // 直接替换共享 Cookie，不触发任何登录/退出通知或窗口焦点事件。
      await setStoreCookie(context, tokenB);
      const stillA = await tab1.locator(".acc-account-who").innerText();
      assert(stillA.includes(userA.nickname), "替换 Cookie 后页面在未核对前仍显示旧身份");
      const patches = [];
      tab1.on("request", (request) => {
        if (request.method() === "PATCH" && new URL(request.url()).pathname === "/api/auth/profile") {
          patches.push(request.postDataJSON());
        }
      });
      const responsePromise = tab1.waitForResponse((response) =>
        response.request().method() === "PATCH" && new URL(response.url()).pathname === "/api/auth/profile",
      );
      await tab1.evaluate(() => document.querySelector(".acc-form")?.requestSubmit());
      const response = await responsePromise;
      const responseBody = await response.json();
      assert.equal(response.status(), 409, "旧表单应被服务端拒绝");
      assert.equal(responseBody.code, "ACCOUNT_CHANGED");
      await waitFor(async () => (await tab1.locator(".acc-account-who").innerText().catch(() => "")).includes(userB.nickname), "页面刷新为当前身份的 B", 15_000);
      await tab1.locator(".lm-feedback.error").waitFor({ state: "visible", timeout: 10_000 });
      const notice = await tab1.locator(".lm-feedback.error").innerText();
      assert(/账号已变化/.test(notice) && /重新填写/.test(notice), `应提示账号变化并重新填写，实际 ${notice}`);
      const formAfter = await tab1.locator('.acc-form input[name="nickname"]').inputValue();
      assert.equal(formAfter, userB.nickname, "拒绝后应显示 B 的新表单而不是旧草稿");
      assert.equal(patches.length, 1, "禁止自动重发旧内容");
      assert.equal(patches[0].expectedUserId, userA.id, "旧表单携带打开时的顾客 ID");
      assert.equal(await nicknameOf(userA.id), userA.nickname);
      assert.equal(await nicknameOf(userB.id), userB.nickname);
      const patchesBeforeRefill = patches.length;
      const fixedNickname = `QA6 无通知 B 重填 ${stamp}`.slice(0, 80);
      await tab1.locator('.acc-form input[name="nickname"]').fill(fixedNickname);
      await tab1.locator('.acc-form button:has-text("保存资料")').click();
      await tab1.locator(".lm-feedback.notice").waitFor({ state: "visible", timeout: 15_000 });
      await waitFor(async () => (await nicknameOf(userB.id)) === fixedNickname, "B 重新填写后保存成功", 15_000);
      assert.equal(await nicknameOf(userA.id), userA.nickname, "A 不得被旧表单或重填修改");
      check(scenario, "noNotice", {
        rejectedStatus: response.status(), code: responseBody.code, notice,
        patchesBeforeRefill, formAfter, nicknameA: await nicknameOf(userA.id), nicknameB: await nicknameOf(userB.id),
      });
      await tab1.screenshot({ path: join(outDir, "p2-store-tabs-no-notice.png"), fullPage: true });
    } finally {
      await context.close();
    }
  });

  await runScenario("P2-store-tabs-late-request", "换号后才到达的旧资料请求被 409 拒绝且不得覆盖 B 界面", async (scenario) => {
    const userA = await createTabUser("late-a", `QA6 迟到 A ${stamp}`);
    const userB = await createTabUser("late-b", `QA6 迟到 B ${stamp}`);
    const tokenA = await createSessionToken(userA.id);
    const context = await tabContext();
    await setStoreCookie(context, tokenA);
    const tab1 = await context.newPage();
    try {
      await tab1.goto(WEB + "/account", { waitUntil: "networkidle" });
      await waitFor(async () => (await tab1.locator('.acc-form input[name="nickname"]').inputValue().catch(() => "")) === userA.nickname, "标签页显示 A 资料");
      await installSignoutRecorder(tab1);
      await tab1.locator('.acc-form input[name="nickname"]').fill("A 迟到旧请求");
      const held = deferred();
      const release = deferred();
      let holdFirst = true;
      let heldBody;
      await tab1.route("**/api/auth/profile", async (route) => {
        if (route.request().method() !== "PATCH" || !holdFirst) return route.continue();
        holdFirst = false;
        heldBody = route.request().postDataJSON();
        held.resolve();
        await release.promise;
        await route.continue();
      });
      await tab1.locator('.acc-form button:has-text("保存资料")').click();
      await held.promise;
      assert.equal(heldBody.expectedUserId, userA.id);
      assert.equal(await nicknameOf(userA.id), userA.nickname, "请求尚未到达服务端时 A 未改动");

      const tokenB = await createSessionToken(userB.id);
      await setStoreCookie(context, tokenB);
      // 模拟另一标签页退出 A 并登录 B：A 的旧会话立即失效。
      await rows("DELETE FROM lm_user_sessions WHERE user_id = ?", [userA.id]);
      await tab1.evaluate(() => window.dispatchEvent(new Event("focus")));
      await waitFor(async () => (await tab1.locator(".acc-account-who").innerText().catch(() => "")).includes(userB.nickname), "标签页切换为 B 身份", 15_000);
      const responsePromise = tab1.waitForResponse((response) =>
        response.request().method() === "PATCH" && new URL(response.url()).pathname === "/api/auth/profile",
      );
      await release.resolve();
      const lateResponse = await responsePromise;
      const lateBody = await lateResponse.json();
      // 延迟到换号后才被服务端处理的旧表单携带 A 的预期 ID 与 B 的 Cookie，应被 409 拒绝。
      assert.equal(lateResponse.status(), 409, "换号后才到达的旧表单应返回 409");
      assert.equal(lateBody.code, "ACCOUNT_CHANGED");
      await wait(600);
      const whoAfter = await tab1.locator(".acc-account-who").innerText();
      assert(whoAfter.includes(userB.nickname), "迟到的旧响应不得覆盖 B 的界面");
      assert.equal(new URL(tab1.url()).pathname, "/account", "不得把 B 推到登录页");
      assert.equal((await signoutEvents(tab1)).length, 0, "迟到的旧响应不得触发全局退出");
      const latePatches = await tab1.locator(".lm-feedback.error").count();
      assert.equal(latePatches, 0, "旧组件迟到响应不得在当前 B 界面弹出旧错误");
      assert.equal(await nicknameOf(userA.id), userA.nickname);
      assert.equal(await nicknameOf(userB.id), userB.nickname);

      const fixedNickname = `QA6 迟到 B 重填 ${stamp}`.slice(0, 80);
      await tab1.locator('.acc-form input[name="nickname"]').fill(fixedNickname);
      await tab1.locator('.acc-form button:has-text("保存资料")').click();
      await tab1.locator(".lm-feedback.notice").waitFor({ state: "visible", timeout: 15_000 });
      await waitFor(async () => (await nicknameOf(userB.id)) === fixedNickname, "B 昵称保存成功", 15_000);
      assert.equal(await nicknameOf(userA.id), userA.nickname, "A 昵称保持不变");
      check(scenario, "lateRequest", {
        lateStatus: lateResponse.status(), lateCode: lateBody.code, signouts: (await signoutEvents(tab1)).length,
        whoAfter, nicknameA: await nicknameOf(userA.id), nicknameB: await nicknameOf(userB.id),
      });
      await tab1.unroute("**/api/auth/profile");
    } finally {
      await context.close();
    }
  });

  await runScenario("P2-admin-category-blocked", "后台分类列表显示阻止原因与停用入口，冲突后刷新列表", async (scenario) => {
    const adminContext = await tabContext();
    const adminPage = await adminContext.newPage();
    let archivedId;
    let archivedProductId;
    let staleId;
    let staleChildId;
    try {
      // 直接建一个仅含已移除商品的新分类，以及一个加载后才新建关联的空分类，均使用隔离库临时数据。
      const [top] = await rows("SELECT id FROM lm_categories WHERE parent_id IS NULL ORDER BY id LIMIT 1");
      const archivedCategory = await rows(
        "INSERT INTO lm_categories (name, slug, parent_id, sort_order, is_active) VALUES (?, ?, ?, 0, TRUE)",
        [`QA6 归档分类 ${stamp}`, `qa6-arch-${stamp}`, top.id],
      );
      archivedId = archivedCategory.insertId;
      const archivedProduct = await rows(
        "INSERT INTO lm_products (spu_code, category_id, title, brand, description, status, deleted_at) VALUES (?, ?, ?, 'QA6', 'QA6 已移除商品', 'OFF_SHELF', NOW())",
        [`QA6-ARCH-${stamp}`, archivedId, `QA6 已移除商品 ${stamp}`],
      );
      archivedProductId = archivedProduct.insertId;
      assert(archivedProductId > 0, "应能建立已移除商品夹具");
      const staleCategory = await rows(
        "INSERT INTO lm_categories (name, slug, parent_id, sort_order, is_active) VALUES (?, ?, ?, 0, TRUE)",
        [`QA6 冲突分类 ${stamp}`, `qa6-conflict-${stamp}`, top.id],
      );
      staleId = staleCategory.insertId;

      // 通过后台界面登录演示管理员；管理员与商城额度独立。
      await adminPage.goto(WEB + "/admin", { waitUntil: "networkidle" });
      await adminPage.locator('input[type="email"]').fill("admin@luomu.demo");
      await adminPage.locator('input[type="password"]').fill("LuoMu@Admin2026");
      await adminPage.locator(".adm-login-form button.adm-btn.primary").click();
      await adminPage.locator(".adm-nav").waitFor({ state: "visible", timeout: 20_000 });
      await adminPage.goto(WEB + "/admin/categories", { waitUntil: "networkidle" });
      const archivedRow = adminPage.locator("tr", { hasText: `QA6 归档分类 ${stamp}` });
      await archivedRow.waitFor({ state: "visible", timeout: 15_000 });
      const archivedText = (await archivedRow.innerText()).replace(/\s+/g, " ");
      assert(/0 件已移除商品|1 件已移除商品/.test(archivedText), `应显示已移除商品原因：${archivedText}`);
      assert(archivedText.includes("不可删除") && archivedText.includes("可停用"), `应显示不可删除与停用入口：${archivedText}`);
      const archivedDelete = archivedRow.locator('button:has-text("删除")');
      assert(await archivedDelete.isDisabled(), "含已移除商品的分类删除按钮应禁用");
      assert((await archivedRow.locator('button:has-text("停用")').count()) === 1, "应保留停用入口");

      // 页面加载时冲突分类为空可删；随后建立关联，点击删除应以 409 刷新列表并显示阻止原因。
      const staleRow = adminPage.locator("tr", { hasText: `QA6 冲突分类 ${stamp}` });
      await staleRow.waitFor({ state: "visible", timeout: 15_000 });
      assert(!(await staleRow.locator('button:has-text("删除")').isDisabled()), "加载时该分类可删");
      const staleChild = await rows(
        "INSERT INTO lm_categories (name, slug, parent_id, sort_order, is_active) VALUES (?, ?, ?, 0, FALSE)",
        [`QA6 新建子分类 ${stamp}`, `qa6-child-${stamp}`, staleId],
      );
      staleChildId = staleChild.insertId;
      let dialogMessage = "";
      adminPage.once("dialog", (dialog) => {
        dialogMessage = dialog.message();
        dialog.accept().catch(() => {});
      });
      const conflictResponse = adminPage.waitForResponse((response) =>
        response.request().method() === "DELETE" && response.url().endsWith(`/api/admin/categories/${staleId}`),
      );
      await staleRow.locator('button:has-text("删除")').click();
      const response = await conflictResponse;
      assert.equal(response.status(), 409, `删除已有关联分类应返回 409，实际 ${response.status()}`);
      assert(dialogMessage.includes(`QA6 冲突分类 ${stamp}`));
      await waitFor(async () => {
        const text = (await staleRow.innerText().catch(() => "")).replace(/\s+/g, " ");
        return text.includes("1 个子分类") && text.includes("不可删除");
      }, "409 后刷新列表并显示子分类阻止原因", 15_000);
      assert(await staleRow.locator('button:has-text("删除")').isDisabled(), "冲突后删除按钮应禁用");
      const refreshedText = (await staleRow.innerText()).replace(/\s+/g, " ");
      // 经营概览品类面板使用相同快照口径说明。
      await adminPage.goto(WEB + "/admin", { waitUntil: "networkidle" });
      await adminPage.locator(".adc-category-panel").waitFor({ state: "visible", timeout: 20_000 });
      const categoryPanelText = (await adminPage.locator(".adc-category-panel").innerText()).replace(/\s+/g, " ");
      assert(categoryPanelText.includes("按付款时一级分类快照"), `品类面板应标明快照口径：${categoryPanelText}`);
      assert(categoryPanelText.includes("品类归属按订单首次付款时"), `品类面板应说明估算口径：${categoryPanelText}`);
      check(scenario, "adminCategory", {
        archivedRow: archivedText, refreshedRow: refreshedText,
        deleteStatus: response.status(), dialogMessage,
        categoryPanel: categoryPanelText.slice(0, 300),
      });
      await adminPage.screenshot({ path: join(outDir, "p2-admin-category-blocked.png"), fullPage: true });
    } finally {
      await adminContext.close();
      try {
        if (staleChildId) await rows("DELETE FROM lm_categories WHERE id = ?", [staleChildId]);
        if (staleId) await rows("DELETE FROM lm_categories WHERE id = ?", [staleId]);
        if (archivedProductId) await rows("DELETE FROM lm_products WHERE id = ?", [archivedProductId]);
        if (archivedId) await rows("DELETE FROM lm_categories WHERE id = ?", [archivedId]);
      } catch {
        /* 清理失败不影响隔离 QA 库后续运行。 */
      }
    }
  });

  await runScenario("P3-admin-orders-sync", "双标签页后台待付款/待发货计数同步、竞态、失败与草稿保留", async (scenario) => {
    const adminContext = await tabContext();
    const adminPage = await adminContext.newPage();
    const buyerContext = await tabContext();
    const buyerPage = await buyerContext.newPage();
    const createdOrders = [];
    let tempProductId;
    let tempSkuId;
    let tempUser;
    let tempAddrId;
    let adminToken;
    try {
      // 准备隔离商品、临时顾客和一笔未过期的基线待付款订单，保证基线待付款 >= 1。
      const [cat] = await rows("SELECT id FROM lm_categories ORDER BY id LIMIT 1");
      const prodRes = await rows(
        "INSERT INTO lm_products (category_id, spu_code, title, brand, description, status) VALUES (?, ?, ?, 'QA6', '计数同步商品', 'ON_SALE')",
        [cat.id, `QA6-SYNC-${stamp}`, `QA6 计数同步商品 ${stamp}`],
      );
      tempProductId = prodRes.insertId;
      const skuRes = await rows(
        "INSERT INTO lm_product_skus (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock) VALUES (?, ?, JSON_OBJECT('颜色','米白'), '米白', 29400, 10000, 10)",
        [tempProductId, `QA6-SYNC-S-${stamp}`],
      );
      tempSkuId = skuRes.insertId;
      tempUser = await createTabUser("sync", `计数测试${stamp}`.slice(0, 20));
      const buyerToken = await createSessionToken(tempUser.id);
      const addrRes = await rows(
        "INSERT INTO lm_addresses (user_id, recipient_name, phone, province, city, district, detail, is_default) VALUES (?, '松间', '00000000000', '广东省', '广州市', '天河区', '虚拟演示地址 101 室', 1)",
        [tempUser.id],
      );
      tempAddrId = addrRes.insertId;
      const [adminRow] = await rows("SELECT id FROM lm_users WHERE email = 'admin@luomu.demo' LIMIT 1");
      adminToken = await createSessionToken(adminRow.id);
      await adminContext.addCookies([{
        name: "lm_admin_session",
        value: adminToken,
        domain: "127.0.0.1",
        path: "/api/admin",
        httpOnly: true,
        sameSite: "Lax",
      }]);
      await setStoreCookie(buyerContext, buyerToken);

      // 创建一笔基线待付款订单（不立即付款，确保待付款基线至少为 1）。
      await buyerPage.goto(WEB + "/", { waitUntil: "domcontentloaded" });
      const placeOrder = async () => {
        const res = await fetch(API + "/orders", {
          method: "POST",
          headers: { Cookie: `lm_session=${buyerToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ addressId: tempAddrId, skuId: tempSkuId, quantity: 1 }),
        });
        const data = await res.json();
        assert.equal(res.status, 201, `下单应成功：${JSON.stringify(data)}`);
        createdOrders.push(data);
        return data;
      };
      await placeOrder();

      // 标签页 1 打开后台订单页并记录基线。
      await adminPage.goto(WEB + "/admin/orders", { waitUntil: "networkidle" });
      await adminPage.locator(".adr-todo-count").first().waitFor({ state: "visible" });
      const readCounts = async () => {
        const texts = await adminPage.locator(".adr-todo-count").allInnerTexts();
        return { toShip: texts[0].trim(), toPay: texts[1].trim() };
      };
      const baseCounts = await readCounts();
      const baseToShip = Number(baseCounts.toShip.replace(/,/g, ""));
      const baseToPay = Number(baseCounts.toPay.replace(/,/g, ""));
      assert(Number.isFinite(baseToPay) && baseToPay >= 1, `基线待付款应 >= 1，实际 ${JSON.stringify(baseCounts)}`);
      assert(Number.isFinite(baseToShip), `基线待发货应为数字，实际 ${JSON.stringify(baseCounts)}`);

      // 标签页 2 新下单 -> 返回原后台按订单号筛选（不刷新网页）。
      const targetOrder = await placeOrder();
      await adminPage.locator('input[name="keyword"]').fill(targetOrder.orderNo);
      await adminPage.locator('form.adm-filters button[type="submit"]').click();
      await adminPage.locator(`button:has-text("${targetOrder.orderNo}")`).waitFor({ state: "visible" });
      await waitFor(async () => {
        const c = await readCounts();
        return c.toPay === String(baseToPay + 1) && c.toShip === String(baseToShip);
      }, `按单号筛选后应显示全局待付款 ${baseToPay + 1}、待发货 ${baseToShip}`, 10_000);
      assert.equal(await adminPage.locator("tbody tr").count(), 1, "表格仅筛出 1 行但顶部仍是全局总数");
      await adminPage.screenshot({ path: join(outDir, "p3-admin-orders-filtered-count.png") });

      // 重复提交相同筛选条件也应重新请求列表与两项计数。
      let repeatList = 0;
      let repeatPay = 0;
      let repeatShip = 0;
      const countListener = (req) => {
        if (req.method() !== "GET") return;
        const u = new URL(req.url());
        if (u.pathname !== "/api/admin/orders") return;
        if (u.searchParams.get("status") === "PENDING_PAYMENT" && u.searchParams.get("pageSize") === "1") repeatPay += 1;
        else if (u.searchParams.get("status") === "PAID" && u.searchParams.get("pageSize") === "1") repeatShip += 1;
        else repeatList += 1;
      };
      adminPage.on("request", countListener);
      await adminPage.locator('form.adm-filters button[type="submit"]').click();
      await waitFor(() => repeatList >= 1 && repeatPay >= 1 && repeatShip >= 1, "重复提交相同条件应刷新列表与计数", 10_000);
      await adminPage.waitForTimeout(200);
      adminPage.off("request", countListener);

      // 无匹配筛选不改变全局计数；清空条件刷新最新数据。
      await adminPage.locator('input[name="keyword"]').fill(`NO-MATCH-${stamp}`);
      await adminPage.locator('form.adm-filters button[type="submit"]').click();
      await adminPage.locator('td.adm-empty-cell:has-text("没有符合当前条件的订单")').waitFor({ state: "visible" });
      assert.equal((await readCounts()).toPay, String(baseToPay + 1));
      await adminPage.locator('button:has-text("清除条件")').click();
      await waitFor(async () => (await adminPage.locator("tbody tr").count()) > 1, "清空条件恢复列表", 10_000);

      // 顾客模拟付款 -> 触发 visibilitychange + focus 合并刷新，待付款回到基线、待发货 +1。
      const payRes = await fetch(`${API}/orders/${targetOrder.orderNo}/pay`, {
        method: "POST",
        headers: { Cookie: `lm_session=${buyerToken}` },
      });
      assert.equal(payRes.status, 200, "模拟付款应成功");
      let burstList = 0;
      let burstPay = 0;
      let burstShip = 0;
      const burstListener = (req) => {
        if (req.method() !== "GET") return;
        const u = new URL(req.url());
        if (u.pathname !== "/api/admin/orders") return;
        if (u.searchParams.get("status") === "PENDING_PAYMENT" && u.searchParams.get("pageSize") === "1") burstPay += 1;
        else if (u.searchParams.get("status") === "PAID" && u.searchParams.get("pageSize") === "1") burstShip += 1;
        else burstList += 1;
      };
      adminPage.on("request", burstListener);
      await adminPage.evaluate(() => {
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(async () => {
        const c = await readCounts();
        return c.toPay === String(baseToPay) && c.toShip === String(baseToShip + 1);
      }, `付款后自动同步应为待付款 ${baseToPay}、待发货 ${baseToShip + 1}`, 10_000);
      await adminPage.waitForTimeout(250);
      adminPage.off("request", burstListener);
      assert.equal(burstList, 1, `同轮聚焦/可见事件应合并为 1 次列表刷新，实际 ${burstList}`);
      assert.equal(burstPay, 1, `同轮聚焦/可见事件应合并为 1 次待付款刷新，实际 ${burstPay}`);
      assert.equal(burstShip, 1, `同轮聚焦/可见事件应合并为 1 次待发货刷新，实际 ${burstShip}`);

      // 自动刷新保留当前页码与正在填写的物流草稿，发货后待发货回到基线。
      const nextBtn = adminPage.locator('button[aria-label="下一页"]');
      if (!(await nextBtn.isDisabled())) {
        await nextBtn.click();
        await waitFor(async () => (await adminPage.locator(".adm-paging-ctrls span").innerText()).includes("第 2 页"), "翻至第 2 页", 10_000);
        await adminPage.evaluate(() => window.dispatchEvent(new Event("focus")));
        await adminPage.waitForTimeout(300);
        assert((await adminPage.locator(".adm-paging-ctrls span").innerText()).includes("第 2 页"), "自动刷新应保留第 2 页");
      }
      await adminPage.locator('button.adr-todo-item:has-text("待发货")').click();
      await adminPage.locator(`button:has-text("${targetOrder.orderNo}")`).waitFor({ state: "visible" });
      await adminPage.locator(`button[aria-label="查看订单 ${targetOrder.orderNo}"]`).click();
      await adminPage.locator(".adr-drawer--order").waitFor({ state: "visible" });
      await adminPage.locator('.adr-drawer--order input[name="carrier"]').fill("模拟物流草稿");
      await adminPage.locator('.adr-drawer--order input[name="trackingNo"]').fill(`DRAFT-${stamp}`);
      await adminPage.evaluate(() => {
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
      });
      await adminPage.waitForTimeout(300);
      assert.equal(await adminPage.locator('.adr-drawer--order input[name="carrier"]').inputValue(), "模拟物流草稿", "自动刷新应保留快递公司草稿");
      assert.equal(await adminPage.locator('.adr-drawer--order input[name="trackingNo"]').inputValue(), `DRAFT-${stamp}`, "自动刷新应保留运单号草稿");
      await adminPage.locator('.adr-drawer--order button:has-text("确认发货")').click();
      await waitFor(async () => {
        const c = await readCounts();
        return c.toShip === String(baseToShip) && c.toPay === String(baseToPay);
      }, `发货后应回到基线待发货 ${baseToShip}、待付款 ${baseToPay}`, 10_000);
      await adminPage.locator('button[aria-label="关闭抽屉"]').click();

      // 延迟响应竞态：旧请求返回 0 但晚到，新请求先返回真实计数，旧响应不得覆盖新结果。
      const staleGate = deferred();
      let payReqIndex = 0;
      await adminPage.route("**/api/admin/orders?status=PENDING_PAYMENT&pageSize=1", async (route) => {
        payReqIndex += 1;
        if (payReqIndex === 1) {
          await staleGate.promise;
          try {
            await route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ items: [], total: 0, page: 1, pageSize: 1, totalPages: 0 }),
            });
          } catch {
            /* 请求已被前端 AbortController 中止，忽略路由收尾错误 */
          }
          return;
        }
        await route.continue();
      });
      await adminPage.locator('button.adr-todo-item:has-text("待付款")').click();
      await waitFor(() => payReqIndex >= 1, "已拦截第 1 次延迟待付款请求", 5_000);
      await adminPage.locator('button.adr-todo-item:has-text("待发货")').click();
      await waitFor(async () => payReqIndex >= 2 && (await readCounts()).toPay === String(baseToPay), "第 2 次最新请求返回真实基线", 10_000);
      staleGate.resolve();
      await adminPage.waitForTimeout(300);
      assert.equal((await readCounts()).toPay, String(baseToPay), "迟到的旧计数 0 不得覆盖最新结果");
      await adminPage.unroute("**/api/admin/orders?status=PENDING_PAYMENT&pageSize=1");

      // 计数请求失败不能误显示为 0，显示占位并支持重试恢复。
      await adminPage.route("**/api/admin/orders?status=PENDING_PAYMENT&pageSize=1", (route) =>
        route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "模拟服务异常" }) }),
      );
      await adminPage.locator('button.adr-todo-item:has-text("待付款")').click();
      await waitFor(async () => (await readCounts()).toPay === "—", "计数失败时应显示占位符而不是 0", 10_000);
      await adminPage.locator('.adr-todo [role="alert"]:has-text("待付款数量刷新失败")').waitFor({ state: "visible" });
      await adminPage.unroute("**/api/admin/orders?status=PENDING_PAYMENT&pageSize=1");
      await adminPage.locator('.adr-todo button:has-text("重试")').click();
      await waitFor(async () => (await readCounts()).toPay === String(baseToPay), "点击重试后恢复实际待付款计数", 10_000);

      check(scenario, "ordersSync", {
        baseToShip, baseToPay,
        repeatRequests: { repeatList, repeatPay, repeatShip },
        burstRequests: { burstList, burstPay, burstShip },
        finalCounts: await readCounts(),
      });
    } finally {
      await adminContext.close();
      await buyerContext.close();
      try {
        for (const order of createdOrders) {
          for (const t of ["lm_email_outbox", "lm_order_events", "lm_order_items", "lm_purchase_logs", "lm_order_item_category_snapshots"]) {
            if (t === "lm_order_item_category_snapshots") {
              await rows("DELETE s FROM lm_order_item_category_snapshots s JOIN lm_order_items i ON i.id = s.order_item_id WHERE i.order_id = ?", [order.id]).catch(() => {});
            } else {
              await rows(`DELETE FROM ${t} WHERE order_id = ?`, [order.id]);
            }
          }
          await rows("DELETE FROM lm_orders WHERE id = ?", [order.id]);
        }
        if (tempAddrId) await rows("DELETE FROM lm_addresses WHERE id = ?", [tempAddrId]);
        if (tempUser) {
          await rows("DELETE FROM lm_user_sessions WHERE user_id = ?", [tempUser.id]);
          await rows("DELETE FROM lm_users WHERE id = ?", [tempUser.id]);
        }
        if (adminToken) {
          await rows("DELETE FROM lm_user_sessions WHERE token_hash = ?", [createHash("sha256").update(adminToken).digest("hex")]);
        }
        if (tempSkuId) await rows("DELETE FROM lm_product_skus WHERE id = ?", [tempSkuId]);
        if (tempProductId) await rows("DELETE FROM lm_products WHERE id = ?", [tempProductId]);
      } catch {
        /* 清理失败不影响隔离库 */
      }
    }
  });

  await runScenario("P3-admin-completed-copy-and-no-mail-preview", "已完成订单评价提示文案准确，且前后台已移除站内邮件预览", async (scenario) => {
    const adminContext = await tabContext();
    const adminPage = await adminContext.newPage();
    const buyerContext = await tabContext();
    const buyerPage = await buyerContext.newPage();
    const orderIds = [];
    let tempProductId;
    let tempSkuId;
    let tempUser;
    let tempAddrId;
    let adminToken;
    try {
      const [cat] = await rows("SELECT id FROM lm_categories ORDER BY id LIMIT 1");
      const prodRes = await rows(
        "INSERT INTO lm_products (category_id, spu_code, title, brand, description, status) VALUES (?, ?, ?, '落木', '完成订单与邮件验收商品', 'ON_SALE')",
        [cat.id, `QA6-MAIL-${stamp}`, `晨光调光台灯验收 ${stamp}`],
      );
      tempProductId = prodRes.insertId;
      const skuRes = await rows(
        "INSERT INTO lm_product_skus (product_id, sku_code, spec_json, spec_summary, price_cents, cost_cents, stock) VALUES (?, ?, JSON_OBJECT('颜色','米白'), '米白', 29400, 10000, 10)",
        [tempProductId, `QA6-MAIL-S-${stamp}`],
      );
      tempSkuId = skuRes.insertId;
      tempUser = await createTabUser("mail", "松间");
      await rows("UPDATE lm_users SET member_tier = 'BRONZE', total_spent_cents = 49000 WHERE id = ?", [tempUser.id]);
      const buyerToken = await createSessionToken(tempUser.id);
      const addrRes = await rows(
        "INSERT INTO lm_addresses (user_id, recipient_name, phone, province, city, district, detail, is_default) VALUES (?, '松间', '00000000000', '广东省', '广州市', '天河区', '课程演示区 1 号楼 101 室', 1)",
        [tempUser.id],
      );
      tempAddrId = addrRes.insertId;
      const [adminRow] = await rows("SELECT id FROM lm_users WHERE email = 'admin@luomu.demo' LIMIT 1");
      adminToken = await createSessionToken(adminRow.id);
      await adminContext.addCookies([{
        name: "lm_admin_session", value: adminToken, domain: "127.0.0.1", path: "/api/admin", httpOnly: true, sameSite: "Lax",
      }]);
      await setStoreCookie(buyerContext, buyerToken);

      const makeCompleted = async (reviewMode) => {
        const created = await fetch(API + "/orders", {
          method: "POST",
          headers: { Cookie: `lm_session=${buyerToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ addressId: tempAddrId, skuId: tempSkuId, quantity: 1 }),
        }).then((r) => r.json());
        orderIds.push(created.id);
        await fetch(`${API}/orders/${created.orderNo}/pay`, { method: "POST", headers: { Cookie: `lm_session=${buyerToken}` } });
        await fetch(`${API}/admin/orders/${created.orderNo}/ship`, {
          method: "POST",
          headers: { Cookie: `lm_admin_session=${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ carrier: "模拟物流", trackingNo: `LMTEST-${reviewMode}-${stamp}` }),
        });
        const completed = await fetch(`${API}/orders/${created.orderNo}/confirm-delivery`, {
          method: "POST", headers: { Cookie: `lm_session=${buyerToken}` },
        }).then((r) => r.json());
        if (reviewMode === "visible" || reviewMode === "hidden") {
          const rev = await fetch(`${API}/orders/${created.orderNo}/items/${completed.items[0].id}/review`, {
            method: "POST",
            headers: { Cookie: `lm_session=${buyerToken}`, "Content-Type": "application/json" },
            body: JSON.stringify({ rating: 5, content: `QA6 评价 ${reviewMode}`, isAnonymous: true }),
          }).then((r) => r.json());
          if (reviewMode === "hidden") {
            await fetch(`${API}/admin/reviews/${rev.id}`, {
              method: "PATCH",
              headers: { Cookie: `lm_admin_session=${adminToken}`, "Content-Type": "application/json" },
              body: JSON.stringify({ isVisible: false }),
            });
          }
        }
        return completed;
      };

      const expectedCopy = "订单已完成。下方可查看关联邮件，顾客评价请前往「评价管理」查看。";
      const visibleOrder = await makeCompleted("visible");
      const hiddenOrder = await makeCompleted("hidden");
      const noneOrder = await makeCompleted("none");
      for (const order of [visibleOrder, hiddenOrder, noneOrder]) {
        await adminPage.goto(`${WEB}/admin/orders?order=${order.orderNo}`, { waitUntil: "networkidle" });
        await adminPage.locator(".adr-drawer--order").waitFor({ state: "visible" });
        const hint = await adminPage.locator(".adr-section--idle .adr-help").innerText();
        assert.equal(hint.trim(), expectedCopy, `订单 ${order.orderNo} 提示文案应准确`);
        const headings = await adminPage.locator(".adr-drawer--order .adr-section h3").allInnerTexts();
        assert.equal(headings.at(-1), "关联邮件", "详情下方仍应以关联邮件结束，不新增评价面板");
        assert(!headings.some((h) => h.includes("评价")), "不应新增评价面板");
      }

      // 顾客端与管理端均保留邮件发送记录，但不再提供站内预览按钮、弹窗/抽屉或 iframe。
      await buyerPage.goto(`${WEB}/orders/${visibleOrder.orderNo}`, { waitUntil: "networkidle" });
      await buyerPage.locator(".acc-mail").first().waitFor({ state: "visible" });
      assert.equal(await buyerPage.locator(".acc-mail").count(), 3, "顾客端应展示 3 条关联邮件记录");
      assert.equal(await buyerPage.locator('button:has-text("预览邮件")').count(), 0, "顾客端不应存在预览邮件按钮");
      assert.equal(await buyerPage.locator("iframe").count(), 0, "顾客端不应存在邮件 iframe");

      await adminPage.goto(`${WEB}/admin/emails`, { waitUntil: "networkidle" });
      const targetMailRow = adminPage.locator("tbody tr", { hasText: visibleOrder.orderNo }).filter({ hasText: "收货通知" });
      await targetMailRow.waitFor({ state: "visible" });
      assert.equal(await adminPage.locator('button:has-text("预览")').count(), 0, "管理端邮件记录不应存在预览按钮");
      assert.equal(await adminPage.locator("iframe").count(), 0, "管理端邮件记录不应存在邮件 iframe");

      // 核对落库邮件正文仍按新模板生成（含北京时间与中文等级），且历史旧邮件保留原文。
      const [dbMail] = await rows(
        "SELECT id, html_body AS html FROM lm_email_outbox WHERE order_id = ? AND email_type = 'DELIVERY_CONFIRM' ORDER BY id DESC LIMIT 1",
        [visibleOrder.id],
      );
      assert(dbMail.html.includes("白银会员") && dbMail.html.includes("（北京时间）"), "落库收货邮件应含中文等级和北京时间");
      assert(!/\b(BRONZE|SILVER|GOLD)\b/.test(dbMail.html), "落库收货邮件不应包含内部枚举");

      const [legacy] = await rows("SELECT id, html_body AS html FROM lm_email_outbox WHERE html_body LIKE '%用于本地预览%' LIMIT 1");
      if (legacy) {
        const legacyRes = await fetch(`${API}/admin/emails/${legacy.id}`, {
          headers: { Cookie: `lm_admin_session=${adminToken}` },
        }).then((r) => r.json());
        assert.equal(legacyRes.html, legacy.html, "历史旧邮件应保留原文可读");
      }

      check(scenario, "completedCopyAndNoPreview", {
        expectedCopy,
        orders: [visibleOrder.orderNo, hiddenOrder.orderNo, noneOrder.orderNo],
        storeMailRows: 3,
        storePreviewButtons: 0,
        adminPreviewButtons: 0,
        legacyPreserved: Boolean(legacy),
      });
    } finally {
      await adminContext.close();
      await buyerContext.close();
      try {
        for (const oid of orderIds) {
          await rows("DELETE FROM lm_reviews WHERE order_id = ?", [oid]);
          await rows("DELETE FROM lm_email_outbox WHERE order_id = ?", [oid]);
          await rows("DELETE FROM lm_order_events WHERE order_id = ?", [oid]);
          await rows("DELETE s FROM lm_order_item_category_snapshots s JOIN lm_order_items i ON i.id = s.order_item_id WHERE i.order_id = ?", [oid]).catch(() => {});
          await rows("DELETE FROM lm_order_items WHERE order_id = ?", [oid]);
          await rows("DELETE FROM lm_purchase_logs WHERE order_id = ?", [oid]);
          await rows("DELETE FROM lm_orders WHERE id = ?", [oid]);
        }
        if (tempAddrId) await rows("DELETE FROM lm_addresses WHERE id = ?", [tempAddrId]);
        if (tempUser) {
          await rows("DELETE FROM lm_user_sessions WHERE user_id = ?", [tempUser.id]);
          await rows("DELETE FROM lm_users WHERE id = ?", [tempUser.id]);
        }
        if (adminToken) {
          await rows("DELETE FROM lm_user_sessions WHERE token_hash = ?", [createHash("sha256").update(adminToken).digest("hex")]);
        }
        if (tempSkuId) await rows("DELETE FROM lm_product_skus WHERE id = ?", [tempSkuId]);
        if (tempProductId) await rows("DELETE FROM lm_products WHERE id = ?", [tempProductId]);
      } catch {
        /* 清理失败不影响隔离库 */
      }
    }
  });
}

try {
  await mkdir(outDir, { recursive: true });
  await main();
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(error);
} finally {
  report.finishedAt = new Date().toISOString();
  report.consoleErrors = [...new Set([...(bucket?.consoleErrors ?? []).map((item) => item.text)])];
  try {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "browser-report.json"), JSON.stringify(report, null, 2), "utf8");
  } catch (error) {
    console.error("写入报告失败", error);
  }
  await db.end().catch(() => {});
  await browser?.close().catch(() => {});
}

if (report.status !== "passed") process.exitCode = 1;
