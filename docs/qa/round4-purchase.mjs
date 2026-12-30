#!/usr/bin/env node
/**
 * 落木第四轮 · 购买路径回归（P0 输入值被静默替换 / P0 规格与数量确认绕过 / P1 旧会话反馈泄漏）。
 *
 * 默认指向隔离 QA 环境：
 *
 *   $env:QA_WEB = "http://127.0.0.1:5186"
 *   $env:QA_API = "http://127.0.0.1:3106"
 *   node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/round4/purchase-before
 *   node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/round4/purchase-after
 *
 * 数据来源：
 * - 商品与规格 ID 全部按 SPU 编码从接口读取，不写死自增 ID；
 * - 库存、挂起、登录失效三类场景用 `page.route` 在浏览器层构造，报告里标注为「拦截构造」；
 * - 真实写入只发生在隔离库 `luomu_mall_qa6`（加购），不提交订单。
 */
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round4/purchase"));
const only = new Set(
  (arg("only", "") ?? "").split(",").map((value) => value.trim()).filter(Boolean),
);
const run = (id) => !only.size || only.has(id);

await mkdir(outDir, { recursive: true });
const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5186").replace(/\/$/, "");
const API = (process.env.QA_API ?? "http://127.0.0.1:3106").replace(/\/$/, "");

function loadPlaywright() {
  const requireFromRepo = createRequire(join(repo, "package.json"));
  for (const name of [process.env.PLAYWRIGHT_MODULE, "playwright", "playwright-core"]) {
    if (!name) continue;
    try {
      return requireFromRepo(name);
    } catch {
      /* 尝试下一个 */
    }
  }
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  return requireFromRepo(join(globalRoot, "@playwright", "cli", "node_modules", "playwright"));
}

function gitInfo() {
  try {
    return {
      commit: execSync("git rev-parse HEAD", { cwd: repo, encoding: "utf8" }).trim(),
      dirty: execSync("git status --porcelain", { cwd: repo, encoding: "utf8" }).trim().length > 0,
    };
  } catch {
    return { commit: null, dirty: null };
  }
}

const playwright = loadPlaywright();
const chromePath = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const engine = arg("engine", "chromium");
if (!["chromium", "firefox", "webkit"].includes(engine)) throw new Error("未知的浏览器内核");
const browser = await playwright[engine].launch({
  ...(engine === "chromium" ? { executablePath: chromePath } : {}),
  headless: true,
});

const BUYER = {
  email: process.env.QA_BUYER_EMAIL ?? "buyer@luomu.demo",
  password: process.env.QA_BUYER_PASSWORD ?? "LuoMu@Buyer2026",
};

const results = [];
const cases = [];
const startedAt = new Date().toISOString();

function check(caseId, name, ok, detail = "") {
  const item = { case: caseId, name, ok: Boolean(ok), detail: String(detail).slice(0, 400) };
  results.push(item);
  const mark = item.ok ? "✔" : "✘";
  console.log(`  ${mark} [${caseId}] ${name}${detail ? ` — ${detail}` : ""}`);
  return item.ok;
}

function recordCase(id, title, notes = {}) {
  cases.push({ id, title, ...notes });
}

/** 每个用例一个干净上下文，避免会话与路由互相污染。 */
async function withPage({ width = 1440, height = 900, touch = false, loggedIn = false } = {}, fn) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
    hasTouch: touch,
    ...(engine === "firefox" ? {} : { isMobile: touch }),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const posts = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/cart/items")) {
      let body = null;
      try {
        body = request.postDataJSON();
      } catch {
        body = request.postData();
      }
      posts.push({ at: Date.now(), body });
    }
  });
  try {
    if (loggedIn) await login(page, BUYER);
    return await fn({ page, context, posts });
  } finally {
    await context.close().catch(() => {});
  }
}

async function login(page, credentials) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const status = await page.evaluate(async (creds) => {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(creds),
      });
      return res.status;
    }, credentials);
    if (status === 200) {
      await page.reload({ waitUntil: "networkidle" });
      return;
    }
    // 登录限流（10 次/分钟）：等一个窗口再试，避免整批用例被 429 拖死。
    if (status !== 429) throw new Error(`登录失败：${status}`);
    await page.waitForTimeout(10_000);
  }
  throw new Error("登录被限流，等待后仍失败。");
}

async function loadCatalog(page) {
  // QA 库会被浏览器回归累积夹具，演示商品不一定在第一页，逐页查找目标 SPU。
  return page.evaluate(async () => {
    const targets = ["LM-SPU-06", "LM-SPU-07", "LM-SPU-11"];
    const details = {};
    for (let pageNo = 1; pageNo <= 100; pageNo += 1) {
      const res = await fetch(`/api/catalog/products?pageSize=100&page=${pageNo}`);
      const pageData = await res.json();
      for (const item of pageData.items ?? []) {
        if (!targets.includes(item.spuCode)) continue;
        const detail = await fetch(`/api/catalog/products/${item.id}`).then((response) => response.json());
        details[item.spuCode] = { id: item.id, skus: detail.skus };
      }
      if (Object.keys(details).length === targets.length || pageNo >= (pageData.totalPages ?? pageNo)) break;
    }
    return details;
  });
}

/** 用拦截把某个 SKU 的库存改成指定值；返回取消函数。 */
async function patchStock(page, skuCode, stock) {
  const handler = async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (Array.isArray(body.skus)) {
      body.skus = body.skus.map((sku) => (sku.skuCode === skuCode ? { ...sku, stock } : sku));
    }
    await route.fulfill({
      response,
      body: JSON.stringify(body),
      headers: { ...response.headers(), "content-type": "application/json; charset=utf-8" },
    });
  };
  await page.route(/\/api\/catalog\/products\/\d+(\?|$)/, handler);
  return () => page.unroute(/\/api\/catalog\/products\/\d+(\?|$)/, handler);
}

/** 退出当前账户，注册并登录一个新的测试账户（昵称固定为「第四轮 B」）。 */
async function switchToNewAccount(page, email) {
  const password = "LuoMu@QA2026";
  return page.evaluate(
    async ({ email: address, password: secret }) => {
      await fetch("/api/auth/logout", { method: "POST" });
      const register = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, nickname: "第四轮 B", password: secret }),
      });
      const login = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, password: secret }),
      });
      return { register: register.status, login: login.status };
    },
    { email, password },
  );
}

const text = async (page, selector) =>
  (await page.locator(selector).first().textContent().catch(() => ""))?.trim() ?? "";
const count = (page, selector) => page.locator(selector).count();
const attr = (page, selector, name) =>
  page.locator(selector).first().getAttribute(name, { timeout: 1500 }).catch(() => null);
/** 旧实现可能已经把页面导航走：点不到就算了，由调用方的断言记录失败原因。 */
const clickIf = (page, selector) => page.locator(selector).first().click({ timeout: 4000 }).catch(() => false);
const onProductPage = (page) => new URL(page.url()).pathname.startsWith("/products/");

async function fillQuantity(page, selector, value) {
  const input = page.locator(selector).first();
  await input.click();
  await input.fill(String(value));
}

/* ── 商品数据 ─────────────────────────────────────────────────────── */

let catalog;
{
  const probe = await browser.newPage({ baseURL: WEB });
  await probe.goto("/products", { waitUntil: "networkidle" });
  await probe.waitForTimeout(500);
  catalog = await loadCatalog(probe);
  await probe.close();
}
const lamp = catalog["LM-SPU-06"];
const cup = catalog["LM-SPU-11"];
const buyerSku = lamp.skus.find((sku) => sku.specSummary === "米白");
const greySku = lamp.skus.find((sku) => sku.specSummary === "岩灰");
const blackSku = lamp.skus.find((sku) => sku.specSummary === "墨黑");
console.log(
  `台灯 id=${lamp.id} 米白=${buyerSku.id}(库存 ${buyerSku.stock}) 岩灰=${greySku.id} 墨黑=${blackSku.id}`,
);

try {
  /* ── P0-A：输入值被静默替换 ─────────────────────────────────────── */

  if (run("R4-01")) {
    recordCase("R4-01", "详情：输入 1.5 后直接点手机固定栏「立即购买」不得按旧数量结算", {
      setup: "拦截把米白库存改成 3；先在场景里选到米白 3 件",
    });
    await withPage({ width: 390, height: 844, touch: true, loggedIn: true }, async ({ page }) => {
      const restore = await patchStock(page, "LM-SPU-06-B", 3);
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      await fillQuantity(page, ".dtl-qty input", "3");
      await page.locator(".dtl-qty input").blur();
      await page.waitForTimeout(150);
      await fillQuantity(page, ".dtl-qty input", "1.5");
      await page.locator(".dtl-buybar-buy:visible").click();
      await page.waitForTimeout(400);
      const url = new URL(page.url());
      check("R4-01", "没有跳转到结算页", url.pathname.startsWith("/products/"), url.pathname + url.search);
      check("R4-01", "输入附近给出了允许范围说明", await count(page, ".lm-qty-msg"));
      const message = await text(page, ".lm-qty-msg");
      check("R4-01", "说明里写清 1–3 的整数范围", /1[–-]3/.test(message) && /整数/.test(message), message);
      await restore();
    });
  }

  if (run("R4-02")) {
    recordCase("R4-02", "详情：库存 3 时输入 99 不得被截断成 3 件结算");
    await withPage({ loggedIn: true }, async ({ page }) => {
      const restore = await patchStock(page, "LM-SPU-06-B", 3);
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      await fillQuantity(page, ".dtl-qty input", "99");
      await page.locator(".dtl-buy-now").click();
      await page.waitForTimeout(400);
      const url = new URL(page.url());
      check("R4-02", "没有跳转到结算页", url.pathname.startsWith("/products/"), url.pathname + url.search);
      check("R4-02", "给出超出范围的说明", await count(page, ".lm-qty-msg"));
      check("R4-02", "数量输入框标为无效", (await attr(page, ".dtl-qty input", "aria-invalid")) === "true");
      await restore();
    });
  }

  if (run("R4-03")) {
    recordCase("R4-03", "详情：合法输入 2 后不失焦，一次点击就按 2 件结算");
    await withPage({ loggedIn: true }, async ({ page }) => {
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      await fillQuantity(page, ".dtl-qty input", "2");
      // 不 blur、不回车，直接点按钮，模拟触屏未失焦的情况。
      await page.locator(".dtl-buy-now").click();
      await page.waitForURL((url) => url.pathname === "/checkout", { timeout: 12_000 }).catch(() => {});
      const url = new URL(page.url());
      check("R4-03", "进入结算页", url.pathname === "/checkout", url.pathname + url.search);
      const quantity = Number(url.searchParams.get("quantity"));
      check("R4-03", "结算参数是 2 件", quantity === 2, `quantity=${url.searchParams.get("quantity")}`);
    });
  }

  if (run("R4-04")) {
    recordCase("R4-04", "快捷选购：原有 2 件时输入 1.5 不得提交旧的 2 件");
    await withPage({ loggedIn: true }, async ({ page, posts }) => {
      await page.goto(`/products?pick=${lamp.id}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
      await fillQuantity(page, ".quick-quantity .lm-qty input", "2");
      await page.locator(".quick-quantity .lm-qty input").blur();
      await page.waitForTimeout(150);
      const before = posts.length;
      await fillQuantity(page, ".quick-quantity .lm-qty input", "1.5");
      await page.locator(".quick-shop .lm-btn.primary").click();
      await page.waitForTimeout(500);
      check("R4-04", "没有发出加购请求", posts.length === before, `POST=${posts.length - before}`);
      check("R4-04", "弹窗里说明了允许范围", await count(page, ".quick-shop .lm-qty-msg"));
    });
  }

  if (run("R4-05")) {
    recordCase("R4-05", "快捷选购：输入 2 后不失焦直接加购，请求体就是 2 件");
    await withPage({ loggedIn: true }, async ({ page, posts }) => {
      await page.goto(`/products?pick=${lamp.id}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
      await fillQuantity(page, ".quick-quantity .lm-qty input", "2");
      await page.locator(".quick-shop .lm-btn.primary").click();
      await page.waitForTimeout(900);
      const last = posts.at(-1)?.body;
      check("R4-05", "只发了一次加购请求", posts.length === 1, `POST=${posts.length}`);
      check("R4-05", "请求体是 2 件", last?.quantity === 2, JSON.stringify(last));
    });
  }

  if (run("R4-06")) {
    recordCase("R4-06", "购物袋数量编辑：非法值不提交，合法值按新数量提交");
    await withPage({ loggedIn: true }, async ({ page }) => {
      const patches = [];
      page.on("request", (request) => {
        if (request.method() === "PATCH" && request.url().includes("/api/cart/items/")) {
          patches.push(request.postDataJSON());
        }
      });
      // 前例刚加购了 2 件，不能依赖购物袋第一行碰巧不是 2。独立准备白釉杯 1 件。
      const target = cup.skus.find((sku) => sku.stock >= 2);
      if (!target) throw new Error("R4-06 需要至少有 2 件库存的白釉杯规格");
      await resetBuyerCart(page, [{ skuId: target.id, quantity: 1, selected: true }]);
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      const input = page.locator(".bag-qty .lm-qty input").first();
      if (!(await input.count())) {
        check("R4-06", "购物袋里有可编辑的商品", false, "购物袋为空，跳过");
      } else {
        await input.click();
        await input.fill("1.5");
        await input.blur();
        await page.waitForTimeout(400);
        check("R4-06", "非法值没有触发 PATCH", patches.length === 0, JSON.stringify(patches));
        check("R4-06", "购物袋里也有允许范围提示", await count(page, ".bag-qty .lm-qty-msg"));
        await input.click();
        await input.fill("2");
        await input.blur();
        await page.waitForTimeout(600);
        check("R4-06", "合法值只提交一次，按 2 件保存", patches.length === 1 &&
          patches[0].quantity === 2 && (await input.inputValue()) === "2", JSON.stringify(patches));
      }
    });
  }

  if (run("R4-07")) {
    recordCase("R4-07", "详情：空值与非数字都不购买，也不清掉错误提示");
    await withPage({ loggedIn: true }, async ({ page }) => {
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      for (const [value, expected] of [
        ["", /数量不能为空/],
        ["   ", /数量不能为空/],
        ["abc", /只接受整数/],
        ["0", /数量超出可选范围/],
      ]) {
        if (!onProductPage(page)) {
          check("R4-07", `输入「${value}」时留在商品页`, false, page.url());
          continue;
        }
        await fillQuantity(page, ".dtl-qty input", value);
        await clickIf(page, ".dtl-buy-now");
        await page.waitForTimeout(250);
        const message = await text(page, ".lm-qty-msg");
        const stillOnPage = onProductPage(page);
        check("R4-07", `输入「${value}」时留在商品页`, stillOnPage, page.url());
        check("R4-07", `输入「${value}」给出对应说明`, expected.test(message), message);
      }
    });
  }

  /* ── P0-B：规格与数量确认绕过 ───────────────────────────────────── */

  if (run("R4-08")) {
    recordCase("R4-08", "pick + qty=0 必须要求先选规格，不能自动代选岩灰");
    await withPage({ loggedIn: true }, async ({ page, posts }) => {
      await page.goto(`/products/${lamp.id}?pick=${lamp.id}&qty=0`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      check("R4-08", "没有任何规格被预选", (await count(page, ".dtl-spec[aria-pressed='true']")) === 0);
      check("R4-08", "数量输入框不可用", await page.locator(".dtl-qty input").isDisabled().catch(() => false));
      check("R4-08", "合计显示 —", (await text(page, ".dtl-subtotal")) === "" || (await text(page, ".dtl-buybar-price strong")) === "—");
      const notice = await text(page, ".dtl-restore");
      check("R4-08", "提示要求重新选择规格", /缺少规格信息|重新选择规格/.test(notice), notice);
      await page.locator(".dtl-buy-now").click();
      await page.waitForTimeout(500);
      check("R4-08", "没有发出加购请求", posts.length === 0, `POST=${posts.length}`);
    });
  }

  if (run("R4-09")) {
    recordCase("R4-09", "pick + qty=2 同样要求先选规格");
    await withPage({ loggedIn: true }, async ({ page }) => {
      await page.goto(`/products/${lamp.id}?pick=${lamp.id}&qty=2`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      check("R4-09", "没有任何规格被预选", (await count(page, ".dtl-spec[aria-pressed='true']")) === 0);
      const notice = await text(page, ".dtl-restore");
      check("R4-09", "提示要求重新选择规格", /缺少规格信息|重新选择规格/.test(notice), notice);
    });
  }

  if (run("R4-10")) {
    recordCase("R4-10", "只带 pick 时保持普通打开（可预选第一件有货规格，不宣称已恢复）");
    await withPage({ loggedIn: false }, async ({ page }) => {
      await page.goto(`/products/${lamp.id}?pick=${lamp.id}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      check("R4-10", "预选了第一件有货的规格", (await count(page, ".dtl-spec[aria-pressed='true']")) === 1);
      const pressed = await text(page, ".dtl-spec[aria-pressed='true']");
      check("R4-10", "预选的是岩灰", /岩灰/.test(pressed), pressed);
      check("R4-10", "没有「已恢复」文案", (await count(page, ".dtl-restore")) === 0);
    });
  }

  if (run("R4-11")) {
    recordCase("R4-11", "登录前 5 件、回跳后库存 3 件：重复点同一颜色不解锁确认", {
      setup: "拦截把米白库存改成 3，地址带 qty=5",
    });
    await withPage({ loggedIn: true }, async ({ page, posts }) => {
      const restore = await patchStock(page, "LM-SPU-06-B", 3);
      await page.goto(
        `/products/${lamp.id}?pick=${lamp.id}&sku=${buyerSku.id}&qty=5`,
        { waitUntil: "networkidle" },
      );
      await page.waitForTimeout(400);
      const notice = await text(page, ".dtl-restore");
      check("R4-11", "说明库存已减少并给出调整后的数量", /3 件/.test(notice), notice);
      check("R4-11", "出现「确认数量 3 件」按钮", (await count(page, ".lm-confirm-qty")) === 1);
      // 重复点击同一颜色：不得清掉待确认状态。
      await clickIf(page, ".dtl-spec:has-text('米白')");
      await page.waitForTimeout(200);
      check("R4-11", "重复点同一颜色后仍在待确认", (await count(page, ".lm-confirm-qty")) === 1);
      await clickIf(page, ".dtl-add-cart");
      await page.waitForTimeout(400);
      check("R4-11", "确认前加购请求为 0", posts.length === 0, `POST=${posts.length}`);
      // 点确认只解除拦截，不自动加购。
      await clickIf(page, ".lm-confirm-qty");
      await page.waitForTimeout(300);
      check("R4-11", "确认数量本身不加购", posts.length === 0, `POST=${posts.length}`);
      await clickIf(page, ".dtl-add-cart");
      await page.waitForTimeout(800);
      check("R4-11", "确认后按 3 件提交", posts.at(-1)?.body?.quantity === 3, JSON.stringify(posts.at(-1)?.body));
      await restore();
    });
  }

  if (run("R4-12")) {
    recordCase("R4-12", "待确认时主动改成 2 件，立即购买与加购都按 2 件");
    await withPage({ loggedIn: true }, async ({ page, posts }) => {
      const restore = await patchStock(page, "LM-SPU-06-B", 3);
      await page.goto(`/products/${lamp.id}?pick=${lamp.id}&sku=${buyerSku.id}&qty=5`, {
        waitUntil: "networkidle",
      });
      await page.waitForTimeout(400);
      await page.locator(".dtl-add-cart").click();
      await page.waitForTimeout(300);
      check("R4-12", "未确认前不加购", posts.length === 0, `POST=${posts.length}`);
      await fillQuantity(page, ".dtl-qty input", "2");
      await page.locator(".dtl-add-cart").click();
      await page.waitForTimeout(800);
      check("R4-12", "改成 2 件后按 2 件提交", posts.at(-1)?.body?.quantity === 2, JSON.stringify(posts.at(-1)?.body));
      await restore();
    });
  }

  /* ── P1：旧会话的成功与错误反馈泄漏 ─────────────────────────────── */

  if (run("R4-13")) {
    recordCase("R4-13", "详情加购挂起 + 收藏 401 退出后，迟到的加购成功不得显示「已加入购物袋」");
    await withPage({ loggedIn: true }, async ({ page }) => {
      let held = null;
      await page.route("**/api/cart/items", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        held = route; // 先挂起，稍后手动放行
      });
      await page.route(/\/api\/favorites\/\d+/, async (route) => {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ code: "AUTH_REQUIRED", error: "登录已失效，请重新登录。" }),
        });
      });
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      await page.locator(".dtl-add-cart").click();
      await page.waitForTimeout(300);
      check("R4-13", "加购请求已被挂起", Boolean(held));
      await page.locator(".dtl-purchase .lm-fav button, .dtl-purchase .lm-btn").filter({ hasText: "收藏" }).first().click();
      await page.waitForTimeout(500);
      check("R4-13", "页头已退出登录", (await count(page, "button[aria-label='账户与订单']")) === 1);
      if (held) {
        await held.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: 1 }),
        });
      }
      await page.waitForTimeout(900);
      const notice = await text(page, ".dtl-buy .lm-feedback.notice");
      check("R4-13", "没有显示「已加入购物袋」", !/已加入购物袋/.test(notice), notice);
      check("R4-13", "没有出现「查看购物袋」链接", (await count(page, ".dtl-purchase a[href='/cart']")) === 0);
      check("R4-13", "页头仍是未登录状态", (await count(page, "button[aria-label='账户与订单']")) === 1);
    });
  }

  if (run("R4-14")) {
    recordCase("R4-14", "弹窗加购成功但刷新购物袋返回登录失效，不得显示成功提示");
    await withPage({ loggedIn: true }, async ({ page }) => {
      // 只在加购成功之后的那次购物袋刷新上返回 401，否则登录态在打开弹窗前就被清掉了。
      let armed = false;
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith("/api/cart/items")) armed = true;
      });
      await page.route(/\/api\/cart(\?|$)/, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        if (armed) {
          armed = false;
          await route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({ code: "AUTH_REQUIRED", error: "登录已失效，请重新登录。" }),
          });
          return;
        }
        return route.continue();
      });
      await page.goto(`/products?pick=${lamp.id}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
      await page.locator(".quick-shop .lm-btn.primary").click();
      await page.waitForTimeout(1500);
      const notice = await text(page, ".quick-shop .lm-feedback.notice");
      check("R4-14", "弹窗没有显示「已加入购物袋」", !/已加入购物袋/.test(notice), notice);
      check("R4-14", "页头已退出登录", (await count(page, "button[aria-label='账户与订单']")) === 1);
    });
  }

  if (run("R4-15")) {
    recordCase("R4-15", "账户 A 发起、切到账户 B 后才收到 A 的成功响应，B 的界面与角标不受影响");
    await withPage({ loggedIn: true }, async ({ page }) => {
      let held = null;
      await page.route("**/api/cart/items", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        held = route;
      });
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      await page.locator(".dtl-add-cart").click();
      await page.waitForTimeout(300);

      // 退出 A 并注册、登录 B。
      const email = `qa4s-${Date.now().toString(36)}@luomu.qa`;
      const status = await switchToNewAccount(page, email);
      await page.goto("/products", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      const badgeBefore = await text(page, ".lm-bag-count, [aria-label='购物袋'] span").catch(() => "");
      check("R4-15", "B 已登录（页头显示昵称）", /第四轮 B/.test(await text(page, ".lm-user-chip")), page.url());
      check("R4-15", "B 的购物袋角标从空开始", !badgeBefore || badgeBefore === "0", `badge=${badgeBefore}`);

      if (held) {
        await held.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: 1 }),
        });
      }
      await page.waitForTimeout(900);
      check("R4-15", "B 仍处于登录状态", /第四轮 B/.test(await text(page, ".lm-user-chip")));
      const badgeAfter = await text(page, ".lm-bag-count, [aria-label='购物袋'] span").catch(() => "");
      check("R4-15", "A 的加购结果没有刷新 B 的角标", badgeAfter === badgeBefore, `${badgeBefore} → ${badgeAfter}`);
      check("R4-15", "页面没有出现「已加入购物袋」", !/已加入购物袋/.test(await page.content()));
      recordCase("R4-15", "账户切换（成功响应）", { register: status.register, login: status.login });
    });
  }

  if (run("R4-16")) {
    recordCase("R4-16", "账户 A 的请求在切到 B 之后返回登录失效，B 不得被旧 401 踢下线", {
      setup: "切换账户走真实界面（退出登录 → 登录表单），不刷新页面，保证 A 的请求仍在途",
    });
    await withPage({ loggedIn: true }, async ({ page }) => {
      let held = null;
      await page.route("**/api/cart/items", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        held = route;
      });
      await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".dtl-spec", { hasText: "米白" }).click();
      await page.locator(".dtl-add-cart").click();
      await page.waitForTimeout(300);
      check("R4-16", "A 的加购请求已被挂起", Boolean(held));

      // 准备账户 B 的凭据（注册走接口，登录走界面）。
      const email = `qa4f-${Date.now().toString(36)}@luomu.qa`;
      const password = "LuoMu@QA2026";
      await page.evaluate(
        async ({ address, secret }) => {
          await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: address, nickname: "第四轮 B", password: secret }),
          });
        },
        { address: email, secret: password },
      );

      // 界面上退出 A，再登录 B；整个过程是 SPA 导航，A 的请求不会被浏览器取消。
      await page.locator("button[aria-label='展开账户菜单']").click();
      await page.locator(".lm-popover button", { hasText: "退出登录" }).click();
      await page.waitForTimeout(600);
      await page.locator("button[aria-label='账户与订单']").click();
      await page.locator(".lm-popover a", { hasText: "登录" }).click();
      await page.waitForURL((url) => url.pathname === "/login", { timeout: 12_000 }).catch(() => {});
      await page.fill("#login-email", email);
      await page.fill("#login-password", password);
      await page.locator(".lm-auth-form button[type='submit'], .lm-auth-form .lm-btn.primary").first().click();
      await page.waitForTimeout(1800);
      check("R4-16", "B 已登录", /第四轮 B/.test(await text(page, ".lm-user-chip")), page.url());

      if (held) {
        await held.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ code: "AUTH_REQUIRED", error: "登录已失效，请重新登录。" }),
        });
      }
      await page.waitForTimeout(1200);
      check("R4-16", "旧 401 没有让 B 退出", /第四轮 B/.test(await text(page, ".lm-user-chip")), page.url());
      check("R4-16", "B 仍然能看到自己的账户菜单", (await count(page, "button[aria-label='展开账户菜单']")) === 1);
    });
  }

  /* ── 第五轮扩展：购物袋结算校验与快捷选购首次真实点击 ─────────── */

  const tray = catalog["LM-SPU-07"];
  const trayIvory = tray.skus.find((sku) => sku.specSummary === "米白") ?? tray.skus[0];
  const cupSku = cup.skus.find((sku) => sku.stock > 0);

  async function resetBuyerCart(page, entries) {
    await page.evaluate(async (items) => {
      await fetch("/api/cart", { method: "DELETE" });
      for (const entry of items) {
        await fetch("/api/cart/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        });
      }
    }, entries);
  }

  if (run("R5-01")) {
    recordCase("R5-01", "购物袋无效数量（1.5/99/0/空）：失焦后与直接点去结算均不能进入结算", {
      setup: "隔离库写入台灯米白 2 件，拦截把该条目库存改为 3",
    });
    for (const [label, width, height, touch, btnSel, noteSel] of [
      ["桌面", 1440, 900, false, ".bag-submit", ".bag-summary-note"],
      ["手机", 390, 844, true, ".bag-bar-submit", ".bag-bar-note"],
    ]) {
      await withPage({ width, height, touch, loggedIn: true }, async ({ page }) => {
        await resetBuyerCart(page, [{ skuId: buyerSku.id, quantity: 2, selected: true }]);
        let patches = 0;
        page.on("request", (req) => {
          if (req.method() === "PATCH" && req.url().includes("/api/cart/items/")) patches += 1;
        });
        await page.route(/\/api\/cart(\?|$)/, async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const res = await route.fetch();
          const json = await res.json();
          json.items = (json.items ?? []).map((item) =>
            item.skuId === buyerSku.id ? { ...item, stock: 3, available: item.quantity <= 3 } : item,
          );
          await route.fulfill({ res, json });
        });
        await page.goto("/cart", { waitUntil: "networkidle" });
        await page.waitForTimeout(400);

        for (const bad of ["1.5", "99", "0", ""]) {
          // 1) 失焦后检查按钮状态与定位
          const input = page.locator(".bag-qty .lm-qty input").first();
          await input.click();
          await input.fill(bad);
          await input.blur();
          await page.waitForTimeout(150);
          const disabled = await page.locator(btnSel).isDisabled();
          const summaryNote = await text(page, noteSel);
          const draftKept = await input.inputValue();
          check(
            `R5-01`,
            `${label} 失焦「${bad || "(空)"}」禁用结算并保留草稿`,
            disabled && draftKept === bad && new URL(page.url()).pathname === "/cart",
            `disabled=${disabled} draft="${draftKept}" note=${summaryNote}`,
          );
          check(
            "R5-01",
            `${label} 失焦「${bad || "(空)"}」提示具体商品与 1–3 范围`,
            summaryNote.includes(lamp.title ?? "晨光调光台灯") || /1[–-]3/.test(summaryNote),
            summaryNote,
          );

          // 2) 恢复为 2 再直接输入非法值不失焦直接点去结算
          await input.click();
          await input.fill("2");
          await input.blur();
          await page.waitForTimeout(200);
          const patchesBeforeDirect = patches;
          await input.click();
          await input.fill(bad);
          const btn = page.locator(btnSel);
          const box = await btn.boundingBox();
          if (box && !(await btn.isDisabled())) {
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          }
          await page.waitForTimeout(300);
          check(
            "R5-01",
            `${label} 不失焦「${bad || "(空)"}」直接点去结算不发 PATCH 也不跳转`,
            patches === patchesBeforeDirect && new URL(page.url()).pathname === "/cart",
            `patches=${patches - patchesBeforeDirect} url=${page.url()}`,
          );
        }

        // 定位按钮应能把焦点送回错误输入框
        const locateBtn = page.locator(".bag-locate-invalid:visible").first();
        if (await locateBtn.count()) {
          await locateBtn.click();
          const focused = await page.evaluate(
            () => document.activeElement === document.querySelector(".bag-qty .lm-qty input"),
          );
          check("R5-01", `${label} 点击定位可聚焦首个错误输入框`, focused);
        }
      });
    }
  }

  if (run("R5-02")) {
    recordCase("R5-02", "购物袋改为合法 1 件后不失焦直接点去结算，真实保存并核对报价与应付金额", {
      setup: "隔离库写入台灯米白 2 件，直接输入 1 后点击去结算",
    });
    await withPage({ loggedIn: true }, async ({ page }) => {
      await resetBuyerCart(page, [{ skuId: buyerSku.id, quantity: 2, selected: true }]);
      const patches = [];
      let quotePayload = null;
      page.on("request", (req) => {
        if (req.method() === "PATCH" && req.url().includes("/api/cart/items/")) {
          patches.push(req.postDataJSON());
        }
      });
      page.on("response", async (res) => {
        if (res.url().includes("/api/orders/preview") && res.status() === 200) {
          quotePayload = await res.json().catch(() => null);
        }
      });
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      const cartData = await page.evaluate(async () => (await fetch("/api/cart")).json());
      const targetItem = cartData.items.find((i) => i.skuId === buyerSku.id);
      const input = page.locator(".bag-qty .lm-qty input").first();
      await input.click();
      await input.fill("1");
      // 不按回车、不手动 blur，直接一次真实点击去结算
      await page.locator(".bag-submit").click();
      await page.waitForURL((url) => url.pathname === "/checkout", { timeout: 15_000 }).catch(() => {});
      await page.locator(".chk-sec-cost").waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(400);

      const url = new URL(page.url());
      const savedCart = await page.evaluate(async () => (await fetch("/api/cart")).json());
      const savedItem = savedCart.items.find((i) => i.id === targetItem.id);
      const quotedItem = quotePayload?.items?.find((i) => i.cartItemId === targetItem.id);
      check("R5-02", "成功进入结算页", url.pathname === "/checkout", url.pathname + url.search);
      check("R5-02", "购物袋 PATCH 数量为 1", patches.at(-1)?.quantity === 1, JSON.stringify(patches));
      check("R5-02", "服务端保存的实际数量为 1", savedItem?.quantity === 1, JSON.stringify(savedItem));
      check("R5-02", "URL 携带正确的购物袋条目 ID", url.searchParams.get("items") === String(targetItem.id), url.search);
      check(
        "R5-02",
        "结算报价件数为 1 且应付金额正确",
        quotedItem?.quantity === 1 && quotePayload?.payableAmountCents === buyerSku.priceCents - (quotePayload?.couponDiscountCents ?? 0) - (quotePayload?.memberDiscountCents ?? 0),
        JSON.stringify({ qty: quotedItem?.quantity, subtotal: quotePayload?.subtotalCents, payable: quotePayload?.payableAmountCents }),
      );
    });
  }

  if (run("R5-03")) {
    recordCase("R5-03", "购物袋未勾选条目的无效草稿不阻止其他有效商品结算，重新勾选再校验、移除清除错误");
    await withPage({ loggedIn: true }, async ({ page }) => {
      await resetBuyerCart(page, [
        { skuId: buyerSku.id, quantity: 2, selected: true },
        { skuId: cupSku.id, quantity: 1, selected: true },
      ]);
      let quotePayload = null;
      page.on("response", async (res) => {
        if (res.url().includes("/api/orders/preview") && res.status() === 200) {
          quotePayload = await res.json().catch(() => null);
        }
      });
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      const cartData = await page.evaluate(async () => (await fetch("/api/cart")).json());
      const lampItem = cartData.items.find((i) => i.skuId === buyerSku.id);
      const cupItem = cartData.items.find((i) => i.skuId === cupSku.id);

      const firstInput = page.locator(".bag-qty .lm-qty input").first();
      await firstInput.click();
      await firstInput.fill("1.5");
      await firstInput.blur();
      await page.waitForTimeout(150);
      check("R5-03", "已选条目无效时去结算禁用", await page.locator(".bag-submit").isDisabled());

      // 取消勾选无效条目：允许其余有效条目结算且不带入无效条目
      await page.locator(".bag-check input[type='checkbox']").first().click();
      await page.waitForTimeout(400);
      check("R5-03", "取消勾选无效条目后去结算恢复可用", !(await page.locator(".bag-submit").isDisabled()));
      await page.locator(".bag-submit").click();
      await page.waitForURL((url) => url.pathname === "/checkout", { timeout: 15_000 }).catch(() => {});
      await page.locator(".chk-sec-cost").waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(400);
      const url = new URL(page.url());
      check(
        "R5-03",
        "只带入有效勾选条目 ID 且报价不含未勾选条目",
        url.searchParams.get("items") === String(cupItem.id) &&
          quotePayload?.items?.length === 1 &&
          quotePayload?.items?.[0]?.cartItemId === cupItem.id,
        `items=${url.searchParams.get("items")} quote=${JSON.stringify(quotePayload?.items?.map((i) => i.cartItemId))}`,
      );

      // 返回购物袋验证：勾选无效条目 -> 取消勾选恢复 -> 原页不刷新重新勾选仍拦截 -> 移除清除错误
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      const firstBox = page.locator(".bag-check input[type='checkbox']").first();
      if (!(await firstBox.isChecked())) {
        await firstBox.click();
        await page.waitForTimeout(350);
      }
      const lampRowInput = page.locator(".bag-qty .lm-qty input").first();
      await lampRowInput.click();
      await lampRowInput.fill("1.5");
      await lampRowInput.blur();
      await page.waitForTimeout(150);
      check("R5-03", "原页重新勾选测试前已选无效草稿拦截结算", await page.locator(".bag-submit").isDisabled());

      await firstBox.click();
      await page.waitForTimeout(350);
      await firstBox.click();
      await page.waitForTimeout(400);
      check("R5-03", "重新勾选存在无效草稿的条目时再次拦截结算", (await firstBox.isChecked()) && (await page.locator(".bag-submit").isDisabled()));

      await page.locator(".bag-del").first().click();
      await page.waitForTimeout(500);
      check(
        "R5-03",
        "移除无效条目后错误状态清除且去结算可用",
        !(await page.locator(".bag-submit").isDisabled()) && (await count(page, ".bag-summary-note.is-error")) === 0,
      );
      void lampItem;
    });
  }

  if (run("R5-04")) {
    recordCase("R5-04", "购物袋慢 PATCH 等待、失败重试保留输入、切换账号时迟到 PATCH 不跳转", {
      setup: "拦截构造慢 PATCH / 500 失败 / 跨账户迟到响应",
    });
    await withPage({ loggedIn: true }, async ({ page }) => {
      await resetBuyerCart(page, [{ skuId: buyerSku.id, quantity: 2, selected: true }]);
      let failOnce = true;
      let holdPatch = null;
      await page.route(/\/api\/cart\/items\/\d+/, async (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        if (failOnce) {
          failOnce = false;
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "模拟保存失败" }),
          });
        }
        await new Promise((r) => setTimeout(r, 350));
        return route.continue();
      });

      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      const input = page.locator(".bag-qty .lm-qty input").first();
      await input.click();
      await input.fill("1");
      await page.locator(".bag-submit").click();
      await page.waitForTimeout(600);
      check(
        "R5-04",
        "PATCH 失败时停留在购物袋并保留可修正输入 1",
        new URL(page.url()).pathname === "/cart" && (await input.inputValue()) === "1",
        `url=${page.url()} val=${await input.inputValue()}`,
      );
      // 再次点击去结算重试：慢 PATCH 完成后才进入结算
      await page.locator(".bag-submit").click();
      await page.waitForURL((url) => url.pathname === "/checkout", { timeout: 15_000 }).catch(() => {});
      check("R5-04", "慢 PATCH 重试成功后进入结算", new URL(page.url()).pathname === "/checkout", page.url());
      await page.unroute(/\/api\/cart\/items\/\d+/);

      // 挂起 PATCH 后切换账户：旧响应到达不得跳转
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      await page.route(/\/api\/cart\/items\/\d+/, async (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        holdPatch = route;
      });
      await page.locator(".bag-qty .lm-qty input").first().click();
      await page.locator(".bag-qty .lm-qty input").first().fill("3");
      await page.locator(".bag-submit").click();
      await page.waitForTimeout(250);
      const email = `qa5cart-${Date.now().toString(36)}@luomu.qa`;
      await switchToNewAccount(page, email);
      if (holdPatch) {
        await holdPatch.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: 1, skuId: buyerSku.id, quantity: 3, selected: true }),
        });
      }
      await page.waitForTimeout(600);
      check("R5-04", "切换账号后迟到 PATCH 响应不触发跳转", new URL(page.url()).pathname !== "/checkout", page.url());
    });
  }

  /* ── 第五轮 P1：快捷选购修改数量后首次真实点击即生效 ───────────── */

  async function realPressAtCenter(page, locator, mode) {
    const beforeBox = await locator.boundingBox();
    if (!beforeBox) return { beforeBox: null, afterBox: null, target: null };
    const cx = beforeBox.x + beforeBox.width / 2;
    const cy = beforeBox.y + beforeBox.height / 2;
    if (mode === "touch") {
      await page.touchscreen.tap(cx, cy);
    } else {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.up();
    }
    await page.waitForTimeout(450);
    const afterBox = await locator.boundingBox().catch(() => null);
    const target = await page.evaluate(
      ([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return el ? `${el.tagName.toLowerCase()}.${String(el.className)}` : null;
      },
      [cx, cy],
    );
    return { beforeBox, afterBox, cx, cy, target };
  }

  if (run("R5-05")) {
    recordCase("R5-05", "快捷选购普通打开：鼠标与触屏修改数量后首次真实点击坐标即生效，拖出取消与双击保护");
    for (const mode of ["mouse", "touch"]) {
      await withPage({ width: 390, height: 844, touch: mode === "touch", loggedIn: true }, async ({ page, posts }) => {
        await page.goto(`/products?pick=${lamp.id}`, { waitUntil: "networkidle" });
        await page.locator(".quick-shop").waitFor({ state: "visible" });
        await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
        const input = page.locator(".quick-quantity .lm-qty input");
        await input.click();
        await input.fill("2");
        const totalBefore = await text(page, ".quick-quantity strong");
        const btn = page.locator(".quick-shop > .lm-btn.primary");
        const hit = await realPressAtCenter(page, btn, mode);
        await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
        check(
          "R5-05",
          `${mode} 普通打开改 2 后首次真实点击即提交 2 件`,
          posts.length === 1 && posts[0]?.body?.quantity === 2 && totalBefore.includes("588"),
          `POST=${posts.length} qty=${posts[0]?.body?.quantity} totalBefore=${totalBefore} beforeY=${Math.round(hit.beforeBox?.y ?? 0)} target=${hit.target}`,
        );
      });
    }

    // 拖出按钮取消 + 快速双击只写一次
    await withPage({ width: 390, height: 844, loggedIn: true }, async ({ page, posts }) => {
      await page.goto(`/products?pick=${lamp.id}`, { waitUntil: "networkidle" });
      await page.locator(".quick-shop").waitFor({ state: "visible" });
      await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
      const input = page.locator(".quick-quantity .lm-qty input");
      await input.click();
      await input.fill("2");
      const btn = page.locator(".quick-shop > .lm-btn.primary");
      const box = await btn.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(10, 10);
      await page.mouse.up();
      await page.waitForTimeout(300);
      check("R5-05", "拖出按钮释放不误加购", posts.length === 0, `POST=${posts.length}`);

      await page.locator(".quick-shop > .lm-btn.primary").dblclick();
      await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(400);
      check("R5-05", "快速双击只发一次加购请求", posts.length === 1, `POST=${posts.length}`);
    });
  }

  if (run("R5-06")) {
    recordCase("R5-06", "快捷选购登录回跳 390×844：改成 1 件不失焦直接点击按钮中心即一次成功并保留锚点与焦点归还");
    for (const mode of ["mouse", "touch"]) {
      await withPage({ width: 390, height: 844, touch: mode === "touch", loggedIn: true }, async ({ page, posts }) => {
        await page.goto(
          `/products?topic=desk&ref=a&ref=b&pick=${lamp.id}&sku=${buyerSku.id}&qty=2#cat-topic-title`,
          { waitUntil: "networkidle" },
        );
        await page.locator(".quick-shop").waitFor({ state: "visible" });
        const input = page.locator(".quick-quantity .lm-qty input");
        await input.click();
        await input.fill("1");
        const btn = page.locator(".quick-shop > .lm-btn.primary");
        const hit = await realPressAtCenter(page, btn, mode);
        await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
        const feedback = await text(page, ".quick-shop .lm-feedback.notice");
        const currentUrl = new URL(page.url());
        check(
          "R5-06",
          `${mode} 登录回跳改 1 后首次真实点击即成功`,
          posts.length === 1 &&
            posts[0]?.body?.quantity === 1 &&
            posts[0]?.body?.skuId === buyerSku.id &&
            /已加入购物袋/.test(feedback),
          `POST=${posts.length} qty=${posts[0]?.body?.quantity} beforeY=${Math.round(hit.beforeBox?.y ?? 0)} target=${hit.target}`,
        );
        check(
          "R5-06",
          `${mode} 成功后清理选购参数并保留锚点与重复查询项`,
          !currentUrl.searchParams.has("pick") &&
            !currentUrl.searchParams.has("sku") &&
            !currentUrl.searchParams.has("qty") &&
            currentUrl.searchParams.getAll("ref").length === 2 &&
            currentUrl.hash === "#cat-topic-title",
          currentUrl.pathname + currentUrl.search + currentUrl.hash,
        );
      });
    }
  }

  if (run("R5-07")) {
    recordCase("R5-07", "快捷选购库存待确认（5 降至 3）：主动改 2 后按钮立即启用且首次真实点击生效");
    for (const mode of ["mouse", "touch"]) {
      await withPage({ width: 390, height: 844, touch: mode === "touch", loggedIn: true }, async ({ page, posts }) => {
        const restore = await patchStock(page, "LM-SPU-06-B", 3);
        await page.goto(`/products?topic=desk&pick=${lamp.id}&sku=${buyerSku.id}&qty=5`, {
          waitUntil: "networkidle",
        });
        await page.locator(".quick-shop").waitFor({ state: "visible" });
        const btn = page.locator(".quick-shop > .lm-btn.primary");
        check("R5-07", `${mode} 未确认前按钮禁用`, await btn.isDisabled());
        await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
        check("R5-07", `${mode} 重复点当前颜色仍不解锁`, await btn.isDisabled());

        const input = page.locator(".quick-quantity .lm-qty input");
        await input.click();
        await input.fill("2");
        check("R5-07", `${mode} 主动输入 2 后按钮立即同步启用`, !(await btn.isDisabled()));
        const hit = await realPressAtCenter(page, btn, mode);
        await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
        check(
          "R5-07",
          `${mode} 库存待确认改 2 后首次真实点击即提交 2 件`,
          posts.length === 1 && posts[0]?.body?.quantity === 2,
          `POST=${posts.length} qty=${posts[0]?.body?.quantity} beforeY=${Math.round(hit.beforeBox?.y ?? 0)}`,
        );
        await restore();
      });
    }
  }

  if (run("R5-08")) {
    recordCase("R5-08", "快捷选购非法 1.5 改回合法 2 首次真实点击生效 + 键盘入口提交");
    for (const mode of ["mouse", "touch"]) {
      await withPage({ width: 390, height: 844, touch: mode === "touch", loggedIn: true }, async ({ page, posts }) => {
        await page.goto(`/products?pick=${lamp.id}`, { waitUntil: "networkidle" });
        await page.locator(".quick-shop").waitFor({ state: "visible" });
        await page.locator(".lm-sku-btn", { hasText: "米白" }).click();
        const input = page.locator(".quick-quantity .lm-qty input");
        await input.click();
        await input.fill("1.5");
        await input.blur();
        await page.waitForTimeout(150);
        check("R5-08", `${mode} 非法值出现范围提示`, (await count(page, ".quick-shop .lm-qty-msg")) === 1);

        await input.click();
        await input.fill("2");
        const btn = page.locator(".quick-shop > .lm-btn.primary");
        const hit = await realPressAtCenter(page, btn, mode);
        await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
        check(
          "R5-08",
          `${mode} 非法改回 2 后首次真实点击提交 2 件`,
          posts.length === 1 && posts[0]?.body?.quantity === 2,
          `POST=${posts.length} qty=${posts[0]?.body?.quantity} beforeY=${Math.round(hit.beforeBox?.y ?? 0)}`,
        );
      });
    }

    // 键盘入口：Enter 提交数量后聚焦按钮空格/回车提交
    await withPage({ width: 1440, height: 900, loggedIn: true }, async ({ page, posts }) => {
      await page.goto(`/products?pick=${lamp.id}&sku=${buyerSku.id}&qty=2`, { waitUntil: "networkidle" });
      await page.locator(".quick-shop").waitFor({ state: "visible" });
      const input = page.locator(".quick-quantity .lm-qty input");
      await input.click();
      await input.fill("3");
      await input.press("Enter");
      await page.locator(".quick-shop > .lm-btn.primary").focus();
      await page.keyboard.press("Enter");
      await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
      check(
        "R5-08",
        "键盘操作可提交调整后的 3 件",
        posts.length === 1 && posts[0]?.body?.quantity === 3,
        `POST=${posts.length} qty=${posts[0]?.body?.quantity}`,
      );
    });
  }
  // 只模拟本轮的会话与购物袋。保存完成后的 GET 可以模拟另一个标签页同时修改。
  async function simulatedBag(page) {
    const initial = {
      id: 85, productId: lamp.id, skuId: buyerSku.id, skuCode: buyerSku.skuCode,
      title: "晨光调光台灯", specSummary: "米白", coverUrl: "/images/products/spu-06.svg",
      priceCents: buyerSku.priceCents, quantity: 2, selected: true, available: true, stock: 3,
    };
    const state = { items: [{ ...initial }], patches: [], navigations: [], change: () => {} };
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = new URL(frame.url());
      if (url.pathname === "/checkout") state.navigations.push(url.searchParams.get("items"));
    });
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/auth/me") return route.fulfill({ json: { id: 81818, nickname: "测试", role: "CUSTOMER", memberTier: "NORMAL" } });
      if (path === "/api/addresses" || path === "/api/favorites") return route.fulfill({ json: [] });
      if (path === "/api/cart") return route.fulfill({ json: { items: state.items } });
      if (path === "/api/cart/items/85" && req.method() === "PATCH") {
        state.patches.push(req.postDataJSON());
        await new Promise((resolve) => setTimeout(resolve, 250));
        Object.assign(state.items[0], req.postDataJSON());
        state.change(state.items);
        return route.fulfill({ json: {} });
      }
      if (path === "/api/cart/items" && req.method() === "POST") return route.fulfill({ json: { id: 85 } });
      return req.method() === "GET" ? route.continue() : route.abort();
    });
    return state;
  }

  if (run("R6-01")) {
    recordCase("R6-01", "保存过程中数量、价格、规格或勾选范围变化，需重新确认（响应拦截）");
    for (const [label, change] of [
      ["数量回退", ([row]) => { row.quantity = 2; }],
      ["涨价", ([row]) => { row.priceCents += 10000; }],
      ["换规格", ([row]) => { row.skuId = greySku.id; row.specSummary = "岩灰"; }],
      ["新增勾选", (rows) => rows.push({ ...rows[0], id: 97, skuId: greySku.id, specSummary: "岩灰" })],
      ["取消勾选", ([row]) => { row.selected = false; }],
    ]) {
      await withPage({}, async ({ page }) => {
        const state = await simulatedBag(page);
        state.change = change;
        await page.goto("/cart", { waitUntil: "networkidle" });
        await fillQuantity(page, ".bag-qty input", 1);
        await page.locator(".bag-submit").click();
        await page.locator(".bag-summary-note[role=alert]").waitFor({ timeout: 1300 }).catch(() => {});
        check("R6-01", label, state.patches.length === 1 && state.navigations.length === 0 &&
          (await text(page, ".bag-summary-note")).includes("重新确认"), JSON.stringify(state));
      });
    }
  }
  if (run("R6-02")) {
    recordCase("R6-02", "390px 触控改数后首次点击结算，连续十次，每次仅保存和导航一次（响应拦截）");
    await withPage({ width: 390, height: 844, touch: true }, async ({ page }) => {
      const state = await simulatedBag(page);
      for (let i = 0; i < 10; ++i) {
        state.items[0].quantity = 2;
        state.patches.length = state.navigations.length = 0;
        await page.goto("/cart", { waitUntil: "networkidle" });
        await fillQuantity(page, ".bag-qty input", 1);
        const box = await page.locator(".bag-bar-submit").boundingBox();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForURL("**/checkout?*", { timeout: 1600 }).catch(() => {});
        check("R6-02", "首次触控 " + (i + 1), state.patches.length === 1 && state.patches[0].quantity === 1 &&
          state.navigations.join(",") === "85", JSON.stringify([state.patches, state.navigations]));
      }
    });
  }
  if (run("R6-03")) {
    recordCase("R6-03", "加购成功后修改数量，原成功提示失效，编辑不产生写入（响应拦截）");
    await withPage({ width: 390, height: 844, touch: true }, async ({ page, posts }) => {
      await simulatedBag(page);
      await page.goto("/products?pick=" + lamp.id + "&sku=" + buyerSku.id + "&qty=2", { waitUntil: "networkidle" });
      const primary = page.locator(".quick-shop button.primary");
      await primary.tap();
      await page.locator(".quick-shop a.primary").waitFor();
      await fillQuantity(page, ".quick-quantity input", 3);
      check("R6-03", "编辑时恢复购买按钮", await primary.isVisible() && posts.length === 1 &&
        posts[0].body.quantity === 2 && !(await text(page, ".quick-shop")).includes("已加入购物袋"));
      if (await primary.isVisible()) {
        await primary.tap();
        await page.locator(".quick-shop a.primary").waitFor();
      }
      check("R6-03", "再次明确加购才写入 3 件", posts.length === 2 && posts[1].body.quantity === 3);
    });
  }
  if (run("R6-04")) {
    recordCase("R6-04", "未编辑时核对最新购物袋，变价后再次确认，失焦保存中点击（响应拦截）");
    await withPage({ width: 390, height: 844, touch: true }, async ({ page }) => {
      const state = await simulatedBag(page);
      await page.goto("/cart", { waitUntil: "networkidle" });
      state.items[0].priceCents += 10000;
      const button = page.locator(".bag-bar-submit");
      await button.tap();
      await page.locator(".bag-bar-note[role=alert]").waitFor();
      check("R6-04", "未编辑时发现价格变化，未发起结算", !state.navigations.length &&
        !state.patches.length && (await text(page, ".bag-bar-note")).includes("重新确认"));
      await button.tap();
      await page.waitForURL("**/checkout?*");
      check("R6-04", "再次确认后才能结算", state.navigations.join(",") === "85" && !state.patches.length);
      state.navigations.length = 0;
      await page.goto("/cart", { waitUntil: "networkidle" });
      await fillQuantity(page, ".bag-qty input", 1);
      await page.locator(".bag-qty input").blur();
      await button.tap();
      await page.waitForURL("**/checkout?*");
      check("R6-04", "已开始保存时等待同一次 PATCH", state.patches.length === 1 &&
        state.patches[0].quantity === 1 && state.navigations.join(",") === "85");
    });
  }
  /* ── 第七轮（五项修复）：手机端价格筛选一次应用 ─────────────────── */

  function trackCatalogRequests(page) {
    const requests = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname !== "/api/catalog/products") return;
      requests.push({
        href: url.href,
        minPriceCents: url.searchParams.get("minPriceCents"),
        maxPriceCents: url.searchParams.get("maxPriceCents"),
        page: url.searchParams.get("page"),
        keyword: url.searchParams.get("keyword"),
        categoryId: url.searchParams.get("categoryId"),
        topic: url.searchParams.get("topic"),
        sort: url.searchParams.get("sort"),
      });
    });
    return requests;
  }

  if (run("R7-01")) {
    recordCase("R7-01", "手机端 320/390/680：输入最低价 70 点底部「应用并查看」，一次查询按 7000 分并保留已应用值");
    for (const width of [320, 390, 680]) {
      await withPage({ width, height: width === 320 ? 680 : 844, touch: true }, async ({ page }) => {
        const requests = trackCatalogRequests(page);
        await page.goto("/products?page=2", { waitUntil: "networkidle" });
        await page.locator(".cat-filter-trigger").click();
        await page.locator(".cat-drawer-panel").waitFor({ state: "visible" });
        await page.locator('.cat-drawer input[name="min"]').fill("70");
        const footer = page.locator(".cat-drawer-foot button");
        const label = (await footer.textContent())?.trim() ?? "";
        check("R7-01", `${width}px 底部按钮变为「应用并查看」`, label === "应用并查看", label);
        requests.length = 0;
        await footer.click();
        await page.waitForURL((url) => url.searchParams.get("minPrice") === "70", { timeout: 10_000 });
        await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/catalog/products").catch(() => {});
        const url = new URL(page.url());
        check("R7-01", `${width}px 写入 minPrice=70`, url.searchParams.get("minPrice") === "70", page.url());
        check("R7-01", `${width}px 回到第 1 页并移除 page`, !url.searchParams.has("page"), page.url());
        const queries = requests.filter((item) => item.minPriceCents === "7000");
        check(
          "R7-01",
          `${width}px 查询按 7000 分执行且只提交一次`,
          requests.length === 1 && queries.length === 1 && queries[0].page === "1",
          JSON.stringify(requests),
        );
        check("R7-01", `${width}px 应用后抽屉关闭`, (await count(page, ".cat-drawer-panel")) === 0);
        await page.locator(".cat-filter-trigger").click();
        await page.locator(".cat-drawer-panel").waitFor({ state: "visible" });
        const applied = await page.locator('.cat-drawer input[name="min"]').inputValue();
        const reopenedLabel = (await page.locator(".cat-drawer-foot button").textContent())?.trim() ?? "";
        check("R7-01", `${width}px 重开抽屉显示已应用值 70`, applied === "70", applied);
        check("R7-01", `${width}px 无改动时底部保留「查看 X 件商品」`, /^查看(?: \d+ )?件商品$/.test(reopenedLabel), reopenedLabel);
        await page.locator('.cat-drawer-head button[aria-label="关闭筛选"]').click();
      });
    }
  }

  if (run("R7-02")) {
    recordCase("R7-02", "手机端 390：双边范围、反转校验保留输入且不关闭、清空价格条件");
    await withPage({ width: 390, height: 844, touch: true }, async ({ page }) => {
      const requests = trackCatalogRequests(page);
      await page.goto("/products", { waitUntil: "networkidle" });
      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("70");
      await page.locator('.cat-drawer input[name="max"]').fill("200");
      requests.length = 0;
      await page.locator(".cat-drawer-foot button").click();
      await page.waitForURL((url) => url.searchParams.get("minPrice") === "70" && url.searchParams.get("maxPrice") === "200");
      await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/catalog/products").catch(() => {});
      check(
        "R7-02",
        "双边范围一次提交 7000–20000 分",
        requests.length === 1 && requests[0].minPriceCents === "7000" && requests[0].maxPriceCents === "20000",
        JSON.stringify(requests),
      );

      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("200");
      await page.locator('.cat-drawer input[name="max"]').fill("70");
      requests.length = 0;
      const urlBefore = page.url();
      await page.locator(".cat-drawer-foot button").click();
      await page.locator(".cat-drawer .lm-feedback.error").waitFor({ state: "visible" });
      const errorText = await text(page, ".cat-drawer .lm-feedback.error");
      check("R7-02", "上下限反转给出原因", errorText.includes("最低价不能高于最高价"), errorText);
      check(
        "R7-02",
        "无效输入保留原值且不关闭抽屉",
        (await count(page, ".cat-drawer-panel")) === 1 &&
          (await page.locator('.cat-drawer input[name="min"]').inputValue()) === "200" &&
          (await page.locator('.cat-drawer input[name="max"]').inputValue()) === "70",
      );
      check("R7-02", "无效输入不更新网址也不发查询", page.url() === urlBefore && requests.length === 0, JSON.stringify(requests));

      // 修正后重新应用，再验证清空。
      await page.locator('.cat-drawer input[name="min"]').fill("70");
      await page.locator('.cat-drawer input[name="max"]').fill("200");
      requests.length = 0;
      await page.locator(".cat-drawer-foot button").click();
      await page.waitForURL((url) => url.searchParams.get("minPrice") === "70" && url.searchParams.get("maxPrice") === "200");
      await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/catalog/products").catch(() => {});
      await page.locator(".cat-filter-trigger").click();
      await page.locator(".cat-drawer-clear").click();
      await page.waitForURL((url) => !url.searchParams.has("minPrice") && !url.searchParams.has("maxPrice"));
      check(
        "R7-02",
        "清除价格条件同时移除两个参数并关闭",
        (await count(page, ".cat-drawer-panel")) === 0 && new URL(page.url()).searchParams.get("minPrice") === null,
        page.url(),
      );

      // 单独填写最高价同样走底部提交并按分查询。
      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="max"]').fill("200");
      requests.length = 0;
      await page.locator(".cat-drawer-foot button").click();
      await page.waitForURL((url) => url.searchParams.get("maxPrice") === "200");
      await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/catalog/products").catch(() => {});
      check(
        "R7-02",
        "单独最高价一次提交 maxPriceCents=20000",
        requests.length === 1 && requests[0].maxPriceCents === "20000" && requests[0].minPriceCents === null,
        JSON.stringify(requests),
      );
    });
  }

  if (run("R7-03")) {
    recordCase("R7-03", "手机端取消编辑与浏览器后退；保留关键词/分类/专题/排序");
    await withPage({ width: 390, height: 844, touch: true }, async ({ page }) => {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      const categories = await page.evaluate(async () => {
        const response = await fetch("/api/catalog/categories");
        return response.json();
      });
      const categoryId = categories[0]?.id;
      const baseQuery = `/products?keyword=${encodeURIComponent("台灯")}&categoryId=${categoryId}&topic=desk&sort=price_asc`;
      await page.goto(baseQuery, { waitUntil: "networkidle" });
      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("70");
      await page.locator(".cat-drawer-foot button").click();
      await page.waitForURL((url) => url.searchParams.get("minPrice") === "70");
      const applied = new URL(page.url());
      check(
        "R7-03",
        "应用价格后保留关键词、分类、专题和排序",
        applied.searchParams.get("keyword") === "台灯" &&
          applied.searchParams.get("categoryId") === String(categoryId) &&
          applied.searchParams.get("topic") === "desk" &&
          applied.searchParams.get("sort") === "price_asc",
        page.url(),
      );
      await page.goBack();
      await page.waitForURL((url) => !url.searchParams.has("minPrice"));
      const backed = new URL(page.url());
      check(
        "R7-03",
        "浏览器后退恢复原筛选组合",
        backed.searchParams.get("keyword") === "台灯" &&
          backed.searchParams.get("categoryId") === String(categoryId) &&
          backed.searchParams.get("topic") === "desk" &&
          backed.searchParams.get("sort") === "price_asc",
        page.url(),
      );
      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("88");
      await page.locator('.cat-drawer-head button[aria-label="关闭筛选"]').click();
      check("R7-03", "关闭按钮只取消本次编辑", (await count(page, ".cat-drawer-panel")) === 0 && !new URL(page.url()).searchParams.has("minPrice"));

      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("99");
      await page.keyboard.press("Escape");
      await page.locator(".cat-drawer-panel").waitFor({ state: "detached" }).catch(() => {});
      const afterEscape = await count(page, ".cat-drawer-panel");
      const afterEscapeValue = new URL(page.url()).searchParams.get("minPrice");
      check("R7-03", "Esc 只取消本次编辑", afterEscape === 0 && afterEscapeValue === null, `panel=${afterEscape} url=${page.url()}`);

      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("77");
      await page.locator(".cat-drawer").evaluate((dialog) => {
        dialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await page.locator(".cat-drawer-panel").waitFor({ state: "detached" }).catch(() => {});
      check("R7-03", "点击遮罩只取消本次编辑", (await count(page, ".cat-drawer-panel")) === 0 && !new URL(page.url()).searchParams.has("minPrice"));

      await page.goto("/products?minPrice=70", { waitUntil: "networkidle" });
      await page.locator(".cat-filter-trigger").click();
      await page.locator('.cat-drawer input[name="min"]').fill("88");
      await page.locator('.cat-drawer-head button[aria-label="关闭筛选"]').click();
      await page.locator(".cat-filter-trigger").click();
      const retained = await page.locator('.cat-drawer input[name="min"]').inputValue();
      check("R7-03", "取消后重开恢复已应用值而非草稿", retained === "70", retained);
      await page.locator('.cat-drawer-head button[aria-label="关闭筛选"]').click();
    });
  }

  if (run("R7-04")) {
    recordCase("R7-04", "桌面宽度保留工具栏表单提交，与手机抽屉互不提交");
    await withPage({ width: 1440, height: 900 }, async ({ page }) => {
      const requests = trackCatalogRequests(page);
      await page.goto("/products", { waitUntil: "networkidle" });
      const triggerVisible = await page.locator(".cat-filter-trigger").isVisible();
      const desktopFormVisible = await page.locator(".cat-bar > .cat-price-form").isVisible();
      check("R7-04", "桌面显示工具栏价格表单且不显示抽屉入口", desktopFormVisible && !triggerVisible);
      const input = page.locator('.cat-bar > .cat-price-form input[name="min"]');
      await input.fill("70");
      requests.length = 0;
      await page.locator(".cat-bar > .cat-price-form button[type=submit]").click();
      await page.waitForURL((url) => url.searchParams.get("minPrice") === "70");
      await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/catalog/products").catch(() => {});
      check(
        "R7-04",
        "桌面提交只发一次 7000 分查询且不打开抽屉",
        requests.length === 1 && requests[0].minPriceCents === "7000" && (await count(page, ".cat-drawer-panel")) === 0,
        JSON.stringify(requests),
      );
      await page.goto("/products?minPrice=70", { waitUntil: "networkidle" });
      const desktopValue = await page.locator('.cat-bar > .cat-price-form input[name="min"]').inputValue();
      check("R7-04", "桌面重载后回显已应用价格", desktopValue === "70", desktopValue);
    });
  }

  void trayIvory;
} finally {
  await browser.close();
  const report = {
    env: { web: WEB, api: API, engine, database: process.env.QA_DB ?? "luomu_mall_qa6" },
    ...gitInfo(),
    startedAt,
    finishedAt: new Date().toISOString(),
    synthetic: true,
    interceptionNote:
      "R6 的会话和购物袋均为浏览器拦截，未写入购物袋。R4、R5 在隔离库使用测试账号和购物袋，部分库存、超时与失效响应使用拦截。",
    cases,
    checks: results,
    summary: {
      total: results.length,
      passed: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).length,
      cases: [...new Set(results.map((item) => item.case))],
    },
  };
  await writeFile(join(outDir, "purchase-report.json"), JSON.stringify(report, null, 2));
  console.log(
    `\n检查 ${report.summary.total} 项：通过 ${report.summary.passed}、失败 ${report.summary.failed} → ${join(outDir, "purchase-report.json")}`,
  );
  if (report.summary.failed > 0) process.exitCode = 1;
}
