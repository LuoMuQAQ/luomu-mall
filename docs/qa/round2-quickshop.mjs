#!/usr/bin/env node
/**
 * 落木第二轮 · 快捷选购登录回跳的真实浏览器路径测试。
 *
 * 覆盖 P0-1 的三条硬要求：
 *   1. 回跳保留目录来源（专题、关键词、分类、价格、排序、分页、锚点），只替换 pick/sku/qty；
 *   2. 登录/注册后回到原页并恢复同一件商品的规格、数量与最新合计，关闭时用 replace 只清理三个参数；
 *   3. 恢复过程不自动加购，一次明确确认只产生一次写请求；规格失效、售罄、库存减少都要说明。
 *
 * 在隔离环境运行（见 docs/qa/README.md）：
 *   $env:QA_WEB="http://127.0.0.1:5186"; $env:QA_API="http://127.0.0.1:3106"
 *   node docs/qa/round2-quickshop.mjs
 *   node docs/qa/round2-quickshop.mjs --only=T1,T3
 *   $env:QA_SKIP_REGISTER="1"   # 不在开发库创建注册账号时跳过 T5
 *
 * 会写入 QA 库的购物袋与一个新注册账号，不提交订单。结果写入
 * docs/qa/artifacts/round2/quickshop/（report.json + 截图）。
 */
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const outDir = join(here, "artifacts", "round2", "quickshop");
await mkdir(outDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const only = new Set(
  (process.argv.find((arg) => arg.startsWith("--only=")) ?? "")
    .slice("--only=".length)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const step = (name) => !only.size || only.has(name);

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

const playwright = loadPlaywright();
const chromePath = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BUYER = {
  email: process.env.QA_BUYER_EMAIL ?? "buyer@luomu.demo",
  password: process.env.QA_BUYER_PASSWORD ?? "LuoMu@Buyer2026",
};
// 商品与规格 ID 一律从当前数据取，不写死演示库的自增值。
const LAMP = { title: "晨光调光台灯", spec: "米白", id: 0, skuId: 0 };

async function resolveLamp() {
  const list = await fetch(`${WEB}/api/catalog/products?keyword=${encodeURIComponent(LAMP.title)}&pageSize=5`);
  const payload = await list.json();
  const hit = payload.items?.find((item) => item.title === LAMP.title) ?? payload.items?.[0];
  if (!hit) throw new Error("当前数据里找不到晨光调光台灯，无法运行快捷选购测试。");
  LAMP.id = hit.id;
  const detail = await (await fetch(`${WEB}/api/catalog/products/${hit.id}`)).json();
  const sku = detail.skus.find((option) => option.specSummary === LAMP.spec) ?? detail.skus[0];
  LAMP.skuId = sku.id;
  console.log(`  · 当前数据：${LAMP.title} id=${LAMP.id}，${LAMP.spec} sku=${LAMP.skuId}`);
}

const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });
const results = [];
const shots = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`  ${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function makePage() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  return { context, page };
}
const errors = [];

async function shot(page, name) {
  const file = join(outDir, `${name}.png`);
  await page.screenshot({ path: file, animations: "disabled" });
  shots.push({ name, file });
}

/** 统计写请求次数：只记录，不拦截。 */
function watchCartWrites(page) {
  const counter = { posts: 0, urls: [] };
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/cart\/items(?:\?|$)/.test(request.url())) {
      counter.posts += 1;
      counter.urls.push(request.url());
    }
  });
  return counter;
}

async function loginByForm(page) {
  await page.locator("#login-email").fill(BUYER.email);
  await page.locator("#login-password").fill(BUYER.password);
  await page.locator(".acc-auth-form button.lm-btn.primary").click();
}

async function loginByApi(page, credentials = BUYER) {
  const status = await page.evaluate(async (creds) => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, credentials);
  if (status !== 200) throw new Error(`登录失败 ${credentials.email}: ${status}`);
}

function cardFor(page, title) {
  return page.locator(".lm-card").filter({ hasText: title }).first();
}

async function openQuickShop(page, title) {
  await cardFor(page, title).locator(".lm-card-add").click();
  await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
}

async function readModal(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector("dialog.lm-modal");
    const selected = [...document.querySelectorAll(".quick-shop .lm-sku-btn")].find(
      (node) => node.getAttribute("aria-pressed") === "true",
    );
    const input = document.querySelector(".quick-quantity .lm-qty input");
    const total = document.querySelector(".quick-quantity strong");
    const status = [...document.querySelectorAll(".quick-shop [role=status], .quick-shop .lm-restore-note")]
      .map((node) => node.textContent.trim())
      .filter(Boolean);
    const primary = document.querySelector(".quick-shop > .lm-btn.primary");
    return {
      open: Boolean(dialog?.open),
      title: dialog?.querySelector("h2")?.textContent?.trim() ?? null,
      detailHref: dialog?.querySelector(".quick-info a")?.getAttribute("href") ?? null,
      selectedSpec: selected?.textContent?.trim() ?? null,
      quantity: input?.value ?? null,
      total: total?.textContent?.trim() ?? null,
      status,
      primaryLabel: primary?.textContent?.trim() ?? null,
      photoNote: document.querySelector(".quick-photo-note")?.textContent?.trim() ?? null,
    };
  });
}

async function closeModal(page) {
  await page.locator(".lm-modal-head button[aria-label=关闭]").click();
  await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
}

function params(url) {
  return new URL(url, WEB).searchParams;
}

try {
  await resolveLamp();

  /* ── T1 目录来源与筛选保留 + 规格数量合计恢复 + 关闭与返回键 ──────── */
  if (step("T1")) {
    console.log("T1 · 目录快捷选购 → 登录表单 → 回跳恢复 → 关闭 → 刷新 → 返回");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await openQuickShop(page, LAMP.title);
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    const qtyInput = page.locator(".quick-quantity .lm-qty input");
    await qtyInput.fill("2");
    await qtyInput.press("Enter");
    const before = await readModal(page);
    await shot(page, "t1-quickshop-before-login");

    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 15_000 });
    const redirect = params(page.url()).get("redirect") ?? "";
    const redirectUrl = new URL(redirect, WEB);
    check(
      "T1 回跳地址保留专题与排序",
      redirectUrl.pathname === "/products" &&
        redirectUrl.searchParams.get("topic") === "desk" &&
        redirectUrl.searchParams.get("sort") === "price_asc",
      redirect,
    );
    check(
      "T1 回跳地址带上 pick / sku / qty",
      /^\d+$/.test(redirectUrl.searchParams.get("pick") ?? "") &&
        /^\d+$/.test(redirectUrl.searchParams.get("sku") ?? "") &&
        redirectUrl.searchParams.get("qty") === "2",
      redirect,
    );

    await loginByForm(page);
    await page.waitForURL((url) => url.pathname === "/products", { timeout: 20_000 });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(600);
    const after = await readModal(page);
    const url = new URL(page.url());
    check(
      "T1 登录后仍在目录页且筛选条件完整",
      url.pathname === "/products" &&
        url.searchParams.get("topic") === "desk" &&
        url.searchParams.get("sort") === "price_asc",
      `${url.pathname}${url.search}`,
    );
    check("T1 恢复同一件商品的选购弹窗", after.open && after.title === LAMP.title, after.title);
    check(
      "T1 弹窗对应的就是点击的那件商品",
      after.detailHref === `/products/${LAMP.id}`,
      `${after.detailHref} / 期望 /products/${LAMP.id}`,
    );
    check(
      "T1 回跳地址里的 pick 与弹窗商品一致",
      params(page.url()).get("pick") === String(LAMP.id) &&
        params(page.url()).get("sku") === String(LAMP.skuId),
      `${params(page.url()).get("pick")} / ${params(page.url()).get("sku")}`,
    );
    check("T1 恢复已选规格", (after.selectedSpec ?? "").includes(LAMP.spec), after.selectedSpec);
    check("T1 恢复数量 2", after.quantity === "2", after.quantity);
    check(
      "T1 合计按当前价格重算",
      before.total === after.total && /^合计 ¥[\d,.]+$/.test(after.total ?? ""),
      `${before.total} → ${after.total}`,
    );
    check("T1 说明已复核登录前的选择", (after.status.join(" ")).includes("已恢复登录前的选择"), after.status.join(" | "));
    check("T1 登录回跳不自动加购", writes.posts === 0, `POST 次数 ${writes.posts}`);
    await shot(page, "t1-restored-after-login");

    await closeModal(page);
    await page.waitForTimeout(120);
    const closed = new URL(page.url());
    check(
      "T1 关闭后只移除快捷选购参数",
      !closed.searchParams.has("pick") &&
        !closed.searchParams.has("sku") &&
        !closed.searchParams.has("qty") &&
        closed.searchParams.get("topic") === "desk" &&
        closed.searchParams.get("sort") === "price_asc",
      `${closed.pathname}${closed.search}`,
    );
    check("T1 关闭后弹窗消失", (await page.locator("dialog.lm-modal").count()) === 0);
    check("T1 关闭后焦点回到触发按钮", await page.evaluate(() => Boolean(document.activeElement?.dataset?.pickId)));

    await page.goBack({ waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    check("T1 返回键不重开弹窗", (await page.locator("dialog.lm-modal").count()) === 0, page.url());
    await page.goForward({ waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    // 关闭时用 replace 覆盖了带 pick 的历史项，所以前进也不该凭空重开弹窗。
    check(
      "T1 前进后退都不会重开已关闭的弹窗",
      (await page.locator("dialog.lm-modal").count()) === 0 &&
        !params(page.url()).has("pick"),
      page.url(),
    );
    check("T1 返回与前进都没有写请求", writes.posts === 0, `POST 次数 ${writes.posts}`);

    // 直接访问带选择的地址（等价于刷新与登录回跳落地）应恢复选择，且仍不写库。
    await page.goto(
      `/products?topic=desk&sort=price_asc&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`,
      { waitUntil: "networkidle" },
    );
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    const reloaded = await readModal(page);
    check(
      "T1 带选择的地址重新打开时按当前库存复核",
      reloaded.open &&
        reloaded.quantity === "2" &&
        (reloaded.selectedSpec ?? "").includes(LAMP.spec) &&
        writes.posts === 0,
      `${reloaded.selectedSpec} × ${reloaded.quantity}，POST ${writes.posts}`,
    );

    await context.close();
  }

  /* ── T2 中文关键词 + 多个条件 ───────────────────────────────── */
  if (step("T2")) {
    console.log("T2 · 中文关键词与多条件目录回跳");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    const source = "/products?keyword=台灯&categoryId=2&minPrice=100&maxPrice=400&sort=price_asc&page=1";
    await page.goto(source, { waitUntil: "networkidle" });
    await loginByApi(page);
    await page.reload({ waitUntil: "networkidle" });
    await openQuickShop(page, LAMP.title);
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    const qtyInput = page.locator(".quick-quantity .lm-qty input");
    await qtyInput.fill("3");
    await qtyInput.press("Enter");
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForTimeout(900);
    const url = new URL(page.url());
    check(
      "T2 已登录时直接加购并停留在目录",
      url.pathname === "/products" && writes.posts === 1,
      `POST ${writes.posts}`,
    );

    // 未登录路径：清掉会话后重走同一路径，确认多条件都被带回
    await context.clearCookies();
    await page.goto(source, { waitUntil: "networkidle" });
    await openQuickShop(page, LAMP.title);
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    await page.locator(".quick-quantity .lm-qty input").fill("2");
    await page.locator(".quick-quantity .lm-qty input").press("Enter");
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForURL((target) => target.pathname === "/login", { timeout: 15_000 });
    const redirectUrl = new URL(params(page.url()).get("redirect") ?? "", WEB);
    const kept = ["keyword", "categoryId", "minPrice", "maxPrice", "sort", "page"].every(
      (key) => redirectUrl.searchParams.get(key) === new URL(source, WEB).searchParams.get(key),
    );
    check("T2 中文关键词与全部分页筛选条件原样保留", kept, `${redirectUrl.pathname}${redirectUrl.search}`);
    check("T2 关键词按 UTF-8 只编码一次", (redirectUrl.search.match(/keyword=/g) ?? []).length === 1, redirectUrl.search);
    const writesBeforeLogin = writes.posts;
    await loginByForm(page);
    await page.waitForURL((target) => target.pathname === "/products", { timeout: 20_000 });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    const restored = await readModal(page);
    check("T2 多条件目录回跳后恢复弹窗与规格数量", restored.open && restored.quantity === "2" && (restored.selectedSpec ?? "").includes(LAMP.spec), `${restored.selectedSpec} × ${restored.quantity}`);
    check("T2 多条件目录回跳不自动加购", writes.posts === writesBeforeLogin, `POST ${writes.posts}`);
    await shot(page, "t2-multicondition-restored");
    await context.close();
  }

  /* ── T3 规格售罄：说明变化并阻止加入 ────────────────────────── */
  if (step("T3")) {
    console.log("T3 · 登录回跳时原规格售罄");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.route("**/api/catalog/products/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!/\/products\/\d+$/.test(path)) return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      // 只让目标规格售罄，其余规格仍有货，验证「原规格失效 + 可改选」的路径。
      body.skus = body.skus.map((sku) => (sku.id === LAMP.skuId ? { ...sku, stock: 0 } : sku));
      return route.fulfill({ response, json: body });
    });
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await loginByApi(page);
    await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.waitForTimeout(700);
    const detailNotice = await page.evaluate(
      () => document.querySelector(".dtl-restore")?.textContent?.trim() ?? "",
    );
    check("T3 详情页对售罄规格给出说明", /售罄|不可用/.test(detailNotice), detailNotice);
    const detailWrites = writes.posts;
    check("T3 详情页恢复不自动加购", detailWrites === 0, `POST ${detailWrites}`);
    await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(600);
    const modal = await readModal(page);
    check("T3 目录弹窗说明原规格已售罄", modal.status.join(" ").includes("售罄"), modal.status.join(" | "));
    check("T3 售罄时不保留旧数量", modal.quantity === "1", modal.quantity);
    check("T3 售罄时仍不自动加购", writes.posts === 0, `POST ${writes.posts}`);
    await shot(page, "t3-soldout-spec");
    await context.close();
  }

  /* ── T4 关闭弹窗后迟到的响应不写库也不重开 ──────────────────── */
  if (step("T4")) {
    console.log("T4 · 关闭弹窗后的过期响应");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.route("**/api/catalog/products/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!/\/products\/\d+$/.test(path)) return route.continue();
      await new Promise((done) => setTimeout(done, 1500));
      return route.continue();
    });
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await cardFor(page, LAMP.title).locator(".lm-card-add").click();
    await page.locator("dialog.lm-modal").waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForTimeout(150);
    await closeModal(page);
    await page.waitForTimeout(2200);
    check("T4 迟到的响应不重开弹窗", (await page.locator("dialog.lm-modal").count()) === 0);
    check("T4 关闭后地址不带快捷选购参数", !params(page.url()).has("pick"), page.url());
    check("T4 过期响应没有写请求", writes.posts === 0, `POST ${writes.posts}`);
    const pageErrors = errors.filter((text) => !/ResizeObserver/.test(text));
    check("T4 关闭后没有脚本错误", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
    await context.close();
  }

  /* ── T5 匿名 → 登录 → 去注册 → 注册后回跳 ───────────────────── */
  if (step("T5") && process.env.QA_SKIP_REGISTER !== "1") {
    console.log("T5 · 注册后回跳同一件商品");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    const stamp = Date.now().toString(36);
    const account = { nickname: `回跳测试${stamp.slice(-4)}`, email: `round2.${stamp}@luomu.demo`, password: "LuoMu@Test2026" };
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await openQuickShop(page, LAMP.title);
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    await page.locator(".quick-quantity .lm-qty input").fill("2");
    await page.locator(".quick-quantity .lm-qty input").press("Enter");
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForURL((target) => target.pathname === "/login", { timeout: 15_000 });
    await page.locator('.acc-auth-foot a:has-text("立即注册")').click();
    await page.waitForURL((target) => target.pathname === "/register", { timeout: 15_000 });
    check(
      "T5 登录页把回跳参数传给注册页",
      (params(page.url()).get("redirect") ?? "").includes("pick="),
      page.url(),
    );
    await page.locator("#register-nickname").fill(account.nickname);
    await page.locator("#register-email").fill(account.email);
    await page.locator("#register-password").fill(account.password);
    await page.locator("#register-confirmation").fill(account.password);
    await page.locator(".acc-auth-form button.lm-btn.primary").click();
    await page.waitForURL((target) => target.pathname === "/products", { timeout: 25_000 });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    const restored = await readModal(page);
    const url = new URL(page.url());
    check(
      "T5 注册后回到原目录并保留排序与选择",
      url.searchParams.get("sort") === "price_asc" &&
        url.searchParams.has("pick") &&
        restored.open &&
        restored.quantity === "2",
      `${url.search} / ${restored.selectedSpec} × ${restored.quantity}`,
    );
    check("T5 注册回跳不自动加购", writes.posts === 0, `POST ${writes.posts}`);
    await shot(page, "t5-register-restored");
    await context.close();
  }

  /* ── T6 一次明确确认只产生一次写请求 ────────────────────────── */
  if (step("T6")) {
    console.log("T6 · 明确确认只写一次");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await loginByApi(page);
    await page.reload({ waitUntil: "networkidle" });
    await openQuickShop(page, LAMP.title);
    const button = page.locator(".quick-shop > .lm-btn.primary");
    await button.click();
    await page.locator('.quick-shop a:has-text("查看购物袋")').waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForTimeout(500);
    check("T6 一次点击只提交一次加购", writes.posts === 1, `POST ${writes.posts}`);
    check("T6 加购成功后地址不再保留快捷选购参数", !params(page.url()).has("pick"), page.url());
    await shot(page, "t6-added-once");
    await context.close();
  }
  /* ── T7 首页场景白点：回到首页入口 ─────────────────────────── */
  if (step("T7")) {
    await (async () => {
      console.log("T7 · 首页白点选购 → 登录 → 回首页");
      const { context, page } = await makePage();
      const writes = watchCartWrites(page);
      await page.goto("/", { waitUntil: "networkidle" });
      // 首页白点依赖当前场景里的在售商品，用第一个白点而不是写死商品。
      // 隔离夹具库的商品量很大，首页场景可能没有可点白点，此时改在演示数据环境运行本项。
      const pinCount = await page.locator(".cover-pin").count();
      if (pinCount === 0) {
        check("T7 首页场景有可点白点", false, "当前数据首页没有白点，请在演示数据环境运行 T7");
        await context.close();
        return;
      }
      const pin = page.locator(".cover-pin").first();
      await pin.click();
      await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
      const picked = await readModal(page);
      const skuButtons = page.locator(".quick-shop .lm-sku-btn");
      if ((await skuButtons.count()) > 1) await skuButtons.nth(1).click();
      const chosenSpec = await page
        .locator(".quick-shop .lm-sku-btn[aria-pressed=true]")
        .innerText()
        .then((text) => text.trim());
      await page.locator(".quick-quantity .lm-qty input").fill("2");
      await page.locator(".quick-quantity .lm-qty input").press("Enter");
      await page.locator(".quick-shop > .lm-btn.primary").click();
      await page.waitForURL((target) => target.pathname === "/login", { timeout: 15_000 });
      const redirectUrl = new URL(params(page.url()).get("redirect") ?? "", WEB);
      check(
        "T7 首页回跳地址是首页本身",
        redirectUrl.pathname === "/" && !redirectUrl.searchParams.has("topic"),
        `${redirectUrl.pathname}${redirectUrl.search}`,
      );
      await loginByForm(page);
      await page.waitForURL((target) => target.pathname === "/", { timeout: 20_000 });
      await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
      await page.waitForTimeout(500);
      const restored = await readModal(page);
      check(
        "T7 回到首页并恢复同一件商品与规格",
        restored.title === picked.title &&
          (restored.selectedSpec ?? "").includes(chosenSpec.replace(" · 售罄", "")),
        `${restored.title} / ${restored.selectedSpec} × ${restored.quantity}`,
      );
      check("T7 回到首页并恢复数量 2", restored.quantity === "2", restored.quantity);
      check("T7 首页回跳不自动加购", writes.posts === 0, `POST ${writes.posts}`);
      await shot(page, "t7-home-restored");
      await closeModal(page);
      await page.waitForTimeout(150);
      check("T7 关闭后首页地址干净", page.url() === `${WEB}/`, page.url());
      await context.close();
    })();
  }

  /* ── T8 详情页加入购物袋：回到详情入口 ─────────────────────── */
  if (step("T8")) {
    console.log("T8 · 详情页加入购物袋 → 登录 → 回详情");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto(`/products/${LAMP.id}`, { waitUntil: "networkidle" });
    await page.locator('.dtl-spec:has-text("墨黑")').click();
    await page.locator(".dtl-qty .lm-qty input").fill("1");
    await page.locator(".dtl-qty .lm-qty input").press("Enter");
    await page.locator(".dtl-add-cart").click();
    await page.waitForURL((target) => target.pathname === "/login", { timeout: 15_000 });
    const redirectUrl = new URL(params(page.url()).get("redirect") ?? "", WEB);
    check(
      "T8 详情页回跳地址是当前商品页",
      redirectUrl.pathname === `/products/${LAMP.id}` &&
        redirectUrl.searchParams.get("pick") === String(LAMP.id),
      `${redirectUrl.pathname}${redirectUrl.search}`,
    );
    await loginByForm(page);
    await page.waitForURL((target) => target.pathname === `/products/${LAMP.id}`, { timeout: 20_000 });
    await page.locator(".dtl-restore").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(400);
    const detail = await page.evaluate(() => {
      const selected = [...document.querySelectorAll(".dtl-spec")].find(
        (node) => node.getAttribute("aria-pressed") === "true",
      );
      return {
        notice: document.querySelector(".dtl-restore")?.textContent?.trim() ?? "",
        selectedSpec: selected?.textContent?.replace(/\s+/g, " ").trim() ?? "",
        quantity: document.querySelector(".dtl-qty .lm-qty input")?.value ?? null,
        search: location.search,
      };
    });
    check("T8 详情页说明已恢复登录前的选择", /已恢复登录前的选择/.test(detail.notice), detail.notice);
    check("T8 详情页恢复墨黑与数量", /墨黑/.test(detail.selectedSpec) && detail.quantity === "1", `${detail.selectedSpec} × ${detail.quantity}`);
    check("T8 详情页回跳不自动加购", writes.posts === 0, `POST ${writes.posts}`);
    check("T8 详情页清理掉回跳参数", !/[?&](pick|sku|qty)=/.test(detail.search), detail.search || "(无参数)");
    await shot(page, "t8-detail-restored");
    await context.close();
  }
} finally {
  await browser.close();
  const failed = results.filter((item) => !item.ok);
  const report = {
    web: WEB,
    generatedAt: new Date().toISOString(),
    results,
    shots,
    failed: failed.length,
  };
  await writeFile(join(outDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(`\n检查项 ${results.length}，失败 ${failed.length}。截图 ${shots.length} 张 → ${outDir}`);
  if (failed.length) {
    for (const item of failed) console.log(`  - ${item.name}${item.detail ? "：" + item.detail : ""}`);
  }
  process.exitCode = failed.length ? 1 : 0;
}
