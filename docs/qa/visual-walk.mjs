#!/usr/bin/env node
/**
 * 落木视觉与路径走查。
 *
 * 在隔离环境运行（见 docs/qa/README.md）：QA API + 前端都指向 QA 库。
 *
 *   $env:QA_WEB="http://127.0.0.1:5186"; $env:QA_API="http://127.0.0.1:3106"
 *   node docs/qa/visual-walk.mjs
 *   node docs/qa/visual-walk.mjs --only=home,detail
 *
 * 截图写入 docs/qa/artifacts/visual/。会写入 QA 库的购物袋，不提交订单。
 */
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const argOf = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
// 默认仍写 docs/qa/artifacts/visual；第四轮实测用 --out 指向 round4，保留旧基线。
const outDir = resolve(repo, argOf("out", "docs/qa/artifacts/visual"));
await mkdir(outDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5186").replace(/\/$/, "");
const only = new Set(
  (process.argv.find((arg) => arg.startsWith("--only=")) ?? "")
    .slice("--only=".length)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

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
const chromePath =
  process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";

const DESKTOP_LOGIN = {
  email: process.env.QA_BUYER_EMAIL ?? "buyer@luomu.demo",
  password: process.env.QA_BUYER_PASSWORD ?? "LuoMu@Buyer2026",
};
const ADMIN_LOGIN = {
  email: process.env.QA_ADMIN_EMAIL ?? "admin@luomu.demo",
  password: process.env.QA_ADMIN_PASSWORD ?? "LuoMu@Admin2026",
};

const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });
const results = [];
const shots = [];

async function makeContext(width, height) {
  return browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
}

async function loginAs(page, credentials, endpoint = "/api/auth/login") {
  const response = await page.evaluate(async ({ creds, endpoint }) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, { creds: credentials, endpoint });
  if (response !== 200) throw new Error(`登录失败 ${credentials.email}: ${response}`);
}

/** 滚动到底部触发懒加载图片，再回到顶部。 */
async function settle(page) {
  await page.evaluate(async () => {
    const step = Math.round(window.innerHeight * 0.8);
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 80));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 150));
  });
  await page.waitForTimeout(200);
}

async function shot(page, name, { full = true } = {}) {
  const file = join(outDir, `${name}.png`);
  await settle(page);
  await page.screenshot({ path: file, fullPage: full, animations: "disabled" });
  shots.push({ name, file });
  console.log(`  ✓ ${name}`);
}

function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) console.log(`  ✗ ${name}${detail ? " — " + detail : ""}`);
}

function step(name) {
  return !only.size || only.has(name);
}

/* ── 顾客：首页 → 快捷选购 → 登录恢复 → 购物袋 → 结算 ───────────── */

async function runCustomer() {
  const context = await makeContext(1440, 900);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !/401/.test(message.text())) consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));

  if (step("home")) {
    console.log("顾客 · 首页");
    await page.goto("/", { waitUntil: "networkidle" });
    await shot(page, "home-1440");
    check("首页一屏一个主标题", (await page.locator("h1").count()) === 1);
    check("书桌为第一幅场景", await page.locator(".cover .scene-desk").isVisible());
    const pins = page.locator(".cover-pin");
    check("书桌白点可选购", (await pins.count()) >= 3, `白点数 ${await pins.count()}`);
  }

  if (step("quickshop")) {
    console.log("顾客 · 快捷选购与登录回跳");
    await page.goto("/", { waitUntil: "networkidle" });
    await page.locator(".cover-pin").first().click();
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 10_000 });
    await shot(page, "quickshop-1440", { full: false });
    const modalTitle = await page.locator(".lm-modal h2").innerText();
    check("快捷选购打开当前商品", modalTitle.length > 0, modalTitle);
    const skuButtons = page.locator(".lm-sku-btn");
    const skuCount = await skuButtons.count();
    check("快捷选购列出规格", skuCount >= 1, `规格数 ${skuCount}`);
    // 选第二个可用规格（非默认），数量 2，然后登录，验证回跳恢复。
    if (skuCount >= 2) await skuButtons.nth(1).click();
    await page.locator(".quick-quantity .lm-qty input").fill("2");
    await page.locator(".quick-quantity .lm-qty input").press("Enter");
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 15_000 });
    const redirect = new URL(page.url()).searchParams.get("redirect") ?? "";
    check("匿名加购把选择带进登录回跳", /pick=\d+/.test(redirect) && /qty=2/.test(redirect), redirect);
    await loginAs(page, DESKTOP_LOGIN);
    await page.waitForTimeout(600);
    const token = await page.evaluate(async () => {
      const res = await fetch("/api/auth/me");
      return res.status;
    });
    check("登录会话建立", token === 200, `me=${token}`);
  }

  await context.close();

  /* 登录态：购物袋、结算、订单、账户 */
  const authed = await makeContext(1440, 900);
  const page2 = await authed.newPage();
  page2.on("pageerror", (error) => consoleErrors.push(String(error)));
  await page2.goto("/", { waitUntil: "networkidle" });
  await loginAs(page2, DESKTOP_LOGIN);

  if (step("cart")) {
    console.log("顾客 · 购物袋");
    await page2.goto("/cart", { waitUntil: "networkidle" });
    await page2.waitForTimeout(900);
    await shot(page2, "cart-1440");
    const h1 = await page2.locator("h1").first().innerText().catch(() => "");
    check("购物袋有主标题", h1.length > 0, h1);
  }

  if (step("checkout")) {
    console.log("顾客 · 结算");
    await page2.goto("/cart", { waitUntil: "networkidle" });
    await page2.waitForTimeout(700);
    const goCheckout = page2.locator('a:has-text("去结算"), button:has-text("去结算")').first();
    if (await goCheckout.count()) {
      await goCheckout.click();
      await page2.waitForURL((url) => url.pathname === "/checkout", { timeout: 20_000 }).catch(() => {});
    }
    if (new URL(page2.url()).pathname === "/checkout") {
      await page2.locator(".lm-checkout-page, main").first().waitFor({ state: "visible" });
      await page2.waitForTimeout(1200);
      await shot(page2, "checkout-1440");
      const submit = page2.locator(".lm-summary-submit:visible, .lm-sticky-submit:visible").first();
      check("结算页可见提交动作", (await submit.count()) > 0);
    } else {
      check("结算页可达", false, page2.url());
    }
  }

  if (step("orders")) {
    console.log("顾客 · 订单");
    await page2.goto("/orders", { waitUntil: "networkidle" });
    await page2.waitForTimeout(800);
    await shot(page2, "orders-1440");
    const orderLink = page2.locator('a[href^="/orders/"]').first();
    if (await orderLink.count()) {
      await orderLink.click();
      await page2.locator("h1").first().waitFor({ state: "visible", timeout: 15_000 });
      await page2.waitForTimeout(800);
      await shot(page2, "order-detail-1440");
    } else {
      check("订单详情可达", false, "列表没有订单链接");
    }
  }

  if (step("account")) {
    console.log("顾客 · 个人中心");
    for (const tab of ["profile", "addresses", "favorites", "reviews"]) {
      await page2.goto(`/account?tab=${tab}`, { waitUntil: "networkidle" });
      await page2.waitForTimeout(700);
      await shot(page2, `account-${tab}-1440`);
    }
  }

  await authed.close();

  /* 窄屏 */
  if (step("mobile")) {
    console.log("顾客 · 窄屏");
    const mobile = await makeContext(390, 844);
    const mpage = await mobile.newPage();
    for (const [name, path] of [
      ["home-390", "/"],
      ["products-390", "/products"],
      ["detail-390", "/products/6"],
      ["login-390", "/login"],
      ["notfound-390", "/nope"],
    ]) {
      await mpage.goto(path, { waitUntil: "networkidle" });
      await mpage.waitForTimeout(500);
      await shot(mpage, name);
    }
    await loginAs(mpage, DESKTOP_LOGIN);
    for (const [name, path] of [
      ["cart-390", "/cart"],
      ["account-390", "/account"],
      ["orders-390", "/orders"],
    ]) {
      await mpage.goto(path, { waitUntil: "networkidle" });
      await mpage.waitForTimeout(700);
      await shot(mpage, name);
    }
    await mobile.close();
  }

  check("顾客端无脚本错误", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
}

/* ── 后台 ─────────────────────────────────────────────────── */

async function runAdmin() {
  const context = await makeContext(1440, 900);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  await page.goto("/admin", { waitUntil: "networkidle" });
  await loginAs(page, ADMIN_LOGIN, "/api/admin/auth/login");

  if (step("admin")) {
    console.log("后台 · 桌面");
    const routes = [
      ["admin-dashboard-1440", "/admin"],
      ["admin-products-1440", "/admin/products"],
      ["admin-categories-1440", "/admin/categories"],
      ["admin-coupons-1440", "/admin/coupons"],
      ["admin-orders-1440", "/admin/orders"],
      ["admin-customers-1440", "/admin/customers"],
      ["admin-reviews-1440", "/admin/reviews"],
      ["admin-logs-1440", "/admin/logs"],
      ["admin-emails-1440", "/admin/emails"],
    ];
    for (const [name, path] of routes) {
      await page.goto(path, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      await shot(page, name);
    }
  }

  await context.close();

  if (step("admin-mobile")) {
    console.log("后台 · 窄屏");
    const mobile = await makeContext(390, 844);
    const mpage = await mobile.newPage();
    await mpage.goto("/admin", { waitUntil: "networkidle" });
    await loginAs(mpage, ADMIN_LOGIN, "/api/admin/auth/login");
    for (const [name, path] of [
      ["admin-dashboard-390", "/admin"],
      ["admin-products-390", "/admin/products"],
      ["admin-orders-390", "/admin/orders"],
    ]) {
      await mpage.goto(path, { waitUntil: "networkidle" });
      await mpage.waitForTimeout(900);
      await shot(mpage, name);
    }
    await mobile.close();
  }

  check("后台无脚本错误", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
}

try {
  await runCustomer();
  await runAdmin();
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  const report = { web: WEB, generatedAt: new Date().toISOString(), results, shots, failed: failed.length };
  await writeFile(join(outDir, "visual-walk-report.json"), JSON.stringify(report, null, 2));
  console.log(`\n检查项 ${results.length}，失败 ${failed.length}。截图 ${shots.length} 张 → ${outDir}`);
  if (failed.length) {
    console.log("失败项：");
    for (const item of failed) console.log(`  - ${item.name}${item.detail ? "：" + item.detail : ""}`);
  }
  process.exitCode = failed.length ? 1 : 0;
}
