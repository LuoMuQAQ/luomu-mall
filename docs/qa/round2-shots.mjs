#!/usr/bin/env node
/**
 * 落木第二轮精修 · 同尺寸改前改后截图与首屏测量。
 *
 * 只读取页面，不做任何写入（除登录接口）。用演示数据即可：
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"
 *   node docs/qa/round2-shots.mjs --out=docs/qa/artifacts/round2/before
 *
 * 可选参数：
 *   --out=<目录>          输出目录，默认 docs/qa/artifacts/round2/shots
 *   --only=home,catalog   只跑其中几段
 *
 * 输出 `measurements.json`，记录目录第一排商品图起点、首屏可见商品数、
 * 首屏关键文案行数与详情页分区位置，供改前改后对照。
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
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round2/shots"));
await mkdir(outDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const only = new Set(
  (arg("only", "") ?? "")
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
const ADMIN = {
  email: process.env.QA_ADMIN_EMAIL ?? "admin@luomu.demo",
  password: process.env.QA_ADMIN_PASSWORD ?? "LuoMu@Admin2026",
};

const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });
const shots = [];
const measurements = {};

async function makeContext(width, height) {
  return browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
}

async function loginAs(page, credentials, endpoint = "/api/auth/login") {
  const status = await page.evaluate(async ({ creds, endpoint }) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, { creds: credentials, endpoint });
  if (status !== 200) throw new Error(`登录失败 ${credentials.email}: ${status}`);
}

async function settle(page) {
  await page.evaluate(async () => {
    const step = Math.round(window.innerHeight * 0.8);
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 120));
  });
  await page.waitForTimeout(180);
}

async function shot(page, name, { full = false, clip } = {}) {
  const file = join(outDir, `${name}.png`);
  await settle(page);
  await page.screenshot({ path: file, fullPage: full, clip, animations: "disabled" });
  shots.push({ name, file });
  console.log(`  ✓ ${name}`);
}

/** 目录首屏：第一排商品图起点、首屏可见卡片数、页头到结果区的信息行数。 */
async function measureCatalog(page, label) {
  const data = await page.evaluate(() => {
    const tile = document.querySelector(".lm-grid .lm-card-photo, .lm-grid .studio-photo, .lm-grid img, .lm-grid .lm-card-stage");
    const cards = [...document.querySelectorAll(".lm-grid > article, .lm-grid > li, .lm-grid > div")];
    const top = (node) => (node ? Math.round(node.getBoundingClientRect().top + window.scrollY) : null);
    const inFold = cards.filter((node) => {
      const box = node.getBoundingClientRect();
      return box.top < window.innerHeight && box.bottom > 0;
    });
    const firstTwoRows = cards.filter((node) => node.getBoundingClientRect().top < window.innerHeight);
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: Math.round(window.scrollY),
      gridTop: top(document.querySelector(".lm-grid")),
      firstTileTop: top(tile),
      cardCount: cards.length,
      cardsInFold: inFold.length,
      cardsStartedInFold: firstTwoRows.length,
      h1: document.querySelector("h1")?.textContent?.trim() ?? null,
      h1Top: top(document.querySelector("h1")),
      headerText: [...document.querySelectorAll(".lm-page h1, .lm-page .cat-lead, .lm-page .cat-kicker, .lm-page .cat-count")]
        .map((node) => node.textContent.trim().replace(/\s+/g, " "))
        .filter(Boolean),
      docHeight: Math.round(document.documentElement.scrollHeight),
    };
  });
  measurements[label] = data;
  console.log(`  · ${label}: 第一排图 y=${data.firstTileTop}（视口 ${data.viewport.width}×${data.viewport.height}），首屏卡片 ${data.cardsInFold}，文档高 ${data.docHeight}`);
  return data;
}

async function measureDetail(page, label) {
  const data = await page.evaluate(() => {
    const top = (selector) => {
      const node = document.querySelector(selector);
      return node ? Math.round(node.getBoundingClientRect().top + window.scrollY) : null;
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      h1: document.querySelector("h1")?.textContent?.trim() ?? null,
      sections: [...document.querySelectorAll(".dtl-section h2, .dtl-scene h2, h2")].map((node) => ({
        text: node.textContent.trim(),
        top: Math.round(node.getBoundingClientRect().top + window.scrollY),
      })),
      stageTop: top(".dtl-stage"),
      ctaTop: top(".dtl-cta"),
      buybarVisible: Boolean(document.querySelector(".dtl-buybar")),
      docHeight: Math.round(document.documentElement.scrollHeight),
    };
  });
  measurements[label] = data;
  console.log(`  · ${label}: 分区 ${data.sections.map((item) => `${item.text}@${item.top}`).join(" / ") || "无"}`);
  return data;
}

async function measureHome(page, label) {
  const data = await page.evaluate(() => ({
    viewport: { width: window.innerWidth, height: window.innerHeight },
    h1: document.querySelector("h1")?.textContent?.trim() ?? null,
    h1Count: document.querySelectorAll("h1").length,
    coverHeight: Math.round(document.querySelector(".cover")?.getBoundingClientRect().height ?? 0),
    shelfTop: Math.round(document.querySelector(".home-shelf")?.getBoundingClientRect().top ?? 0),
    docHeight: Math.round(document.documentElement.scrollHeight),
    sections: [...document.querySelectorAll("h2")].map((node) => node.textContent.trim()),
  }));
  measurements[label] = data;
  return data;
}

try {
  /* ── 匿名：首页、目录、专题、详情 ─────────────────────────── */
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [390, 844],
  ]) {
    const size = `${width}x${height}`;
    const context = await makeContext(width, height);
    const page = await context.newPage();

    if (step("home")) {
      await page.goto("/", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      await measureHome(page, `home-${size}`);
      await shot(page, `home-${size}`, { full: true });
    }

    if (step("catalog")) {
      await page.goto("/products", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      await measureCatalog(page, `catalog-${size}`);
      await shot(page, `catalog-${size}`);
      await shot(page, `catalog-${size}-full`, { full: true });
    }

    if (step("topic")) {
      await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      await measureCatalog(page, `topic-${size}`);
      await shot(page, `topic-${size}`, { full: true });
    }

    if (step("detail")) {
      for (const [label, id] of [
        ["lamp", 6],
        ["cup", 11],
      ]) {
        await page.goto(`/products/${id}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(500);
        await measureDetail(page, `detail-${label}-${size}`);
        await shot(page, `detail-${label}-${size}`, { full: true });
      }
    }

    await context.close();
  }

  /* ── 登录态：购物袋、结算、订单 ───────────────────────────── */
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const size = `${width}x${height}`;
    const context = await makeContext(width, height);
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await loginAs(page, BUYER);
    await page.goto("/cart", { waitUntil: "networkidle" });
    await page.waitForTimeout(900);

    if (step("cart")) {
      if (!new URL(page.url()).pathname.endsWith("/cart")) {
        await page.goto("/cart", { waitUntil: "networkidle" });
      }
      await shot(page, `cart-${size}`);
      await shot(page, `cart-${size}-full`, { full: true });
    }

    if (step("checkout")) {
      const go = page
        .locator('a:has-text("去结算"):visible, button:has-text("去结算"):visible')
        .first();
      if (await go.count()) {
        await go.click();
        await page.waitForURL((url) => url.pathname === "/checkout", { timeout: 20_000 }).catch(() => {});
      }
      if (new URL(page.url()).pathname === "/checkout") {
        await page.locator(".lm-summary-submit:visible, .lm-sticky-submit:visible").first().waitFor({ timeout: 20_000 }).catch(() => {});
        await page.waitForTimeout(1200);
        await shot(page, `checkout-${size}`);
        await shot(page, `checkout-${size}-full`, { full: true });
      } else {
        console.log(`  ! ${size} 结算页不可达：${page.url()}`);
      }
    }

    await context.close();
  }

  /* ── 后台：概览 ──────────────────────────────────────────── */
  if (step("admin")) {
    const context = await makeContext(1440, 900);
    const page = await context.newPage();
    await page.goto("/admin", { waitUntil: "networkidle" });
    await loginAs(page, ADMIN, "/api/admin/auth/login");
    await page.goto("/admin", { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    await shot(page, "admin-dashboard-1440x900", { full: true });
    const admin = await page.evaluate(() => {
      const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
      return {
        metrics: [...document.querySelectorAll(".adc-metric, .adc-kpi")].map((node) =>
          node.textContent.trim().replace(/\s+/g, " "),
        ),
        tableHeaders: [...document.querySelectorAll(".adc-table table thead th")].map((node) => node.textContent.trim()),
        firstRow: [...document.querySelectorAll(".adc-table table tbody tr:first-child td")].map((node) =>
          node.textContent.trim().replace(/\s+/g, " "),
        ),
        conversionText: text(".adc-metric:last-child"),
      };
    });
    measurements["admin-dashboard"] = admin;
    await context.close();
  }
} finally {
  await browser.close();
  const report = { web: WEB, generatedAt: new Date().toISOString(), shots, measurements };
  await writeFile(join(outDir, "measurements.json"), JSON.stringify(report, null, 2));
  console.log(`\n截图 ${shots.length} 张 → ${outDir}`);
}
