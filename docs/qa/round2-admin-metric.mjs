#!/usr/bin/env node
/**
 * P0-3 拦截验证：后台「每百次详情浏览支付订单数」的展示与口径说明。
 *
 * 三组数据由 Playwright `page.route` 伪造 `/api/admin/analytics` 注入，**不是真实经营数据**：
 *   200 笔   —— 2 笔支付 / 1 次详情浏览
 *   0 笔     —— 0 笔支付 / 5 次详情浏览
 *   —（无可用比值）—— 3 笔支付 / 0 次详情浏览
 * 只覆盖概览与商品行的 paidOrders / viewCount / conversionPct（以及概览 productViews），
 * 其余字段沿用真实接口返回，保证页面结构与真实一致。
 *
 * 同一脚本还有一段真实数据核对：读取真实接口的 overview.productViews 与每个商品行的
 * viewCount，核对页面上的值由一个明确分母算出，并用键盘 / 点击展开口径说明后截图。
 *
 * 截图与证据写入 docs/qa/artifacts/round2/after-admin/。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"; $env:QA_API="http://127.0.0.1:3000"
 *   node docs/qa/round2-admin-metric.mjs
 */
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const outDir = join(here, "artifacts", "round2", "after-admin");
await mkdir(outDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const API = (process.env.QA_API ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const ADMIN = {
  email: process.env.QA_ADMIN_EMAIL ?? "admin@luomu.demo",
  password: process.env.QA_ADMIN_PASSWORD ?? "LuoMu@Admin2026",
};
const RATE_LABEL = "每百次详情浏览支付订单数";
const SHORT_LABEL = "支付订单 / 百次浏览";
const decimal = new Intl.NumberFormat("zh-CN");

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

/** 与产品代码独立的校验口径：已支付订单 ÷ 详情浏览 × 100，两位小数；无分母为 —。 */
function expectedRate(paidOrders, viewCount) {
  if (!(viewCount > 0)) return "—";
  const value = Math.round((paidOrders / viewCount) * 10000) / 100;
  return `${decimal.format(value)} 笔`;
}

/** 用真实接口数据做底，只改与指标相关的字段；其余结构与真实响应一致。 */
function withRate(base, paidOrders, viewCount) {
  const conversionPct = viewCount > 0 ? Math.round((paidOrders / viewCount) * 10000) / 100 : 0;
  return {
    ...base,
    overview: { ...base.overview, paidOrders, productViews: viewCount, conversionPct },
    products: base.products.map((item) => ({ ...item, paidOrders, viewCount, conversionPct })),
  };
}

async function fetchRealReport() {
  const login = await fetch(API + "/api/admin/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ADMIN),
  });
  if (!login.ok) throw new Error(`真实接口登录失败：${login.status}`);
  const cookie = (login.headers.getSetCookie?.() ?? []).map((item) => item.split(";")[0]).join("; ");
  if (!cookie) throw new Error("真实接口登录响应没有 Set-Cookie");
  const response = await fetch(API + "/api/admin/analytics", { headers: { cookie } });
  if (!response.ok) throw new Error(`读取真实报表失败：${response.status}`);
  return response.json();
}

const results = [];
const failures = [];
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  if (!ok) failures.push({ name, actual, expected });
  console.log(`  ${ok ? "✓" : "✗"} ${name}：${JSON.stringify(actual)}${ok ? "" : ` ≠ ${JSON.stringify(expected)}`}`);
  return ok;
}

async function readDashboard(page) {
  return page.evaluate(() => {
    const metrics = [...document.querySelectorAll(".adc-metric")].map((node) => ({
      label: node.querySelector(".adc-metric-label")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      value: node.querySelector(".adc-metric-value")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      note: node.querySelector(".adc-metric-note")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    }));
    const table = document.querySelector(".adc-top-panel .adc-table table");
    const help = document.querySelector(".adc-kpi-help");
    return {
      metrics,
      rate: metrics.find((item) => item.label === "每百次详情浏览支付订单数") ?? null,
      views: metrics.find((item) => item.label === "商品浏览") ?? null,
      headers: table ? [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim()) : [],
      rows: table
        ? [...table.querySelectorAll("tbody tr")].map((tr) =>
            [...tr.querySelectorAll("td")].map((td) => td.textContent.replace(/\s+/g, " ").trim()),
          )
        : [],
      helpOpen: help?.open ?? null,
      helpSummary: help?.querySelector("summary")?.textContent?.trim() ?? null,
      helpText: help?.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
    };
  });
}

/** 验证说明既能用键盘展开收起，也能点击展开；返回每一步的实际 open 状态。 */
async function exerciseHelpToggle(page) {
  const help = page.locator(".adc-kpi-help");
  const summary = page.locator(".adc-kpi-help > summary");
  const open = () => help.evaluate((node) => node.open);
  const states = { initial: await open() };
  await summary.focus();
  await page.keyboard.press("Enter");
  states.enterOpens = await open();
  await page.keyboard.press("Space");
  states.spaceCloses = await open();
  await page.keyboard.press("Enter");
  states.enterReopens = await open();
  await summary.click();
  states.clickCloses = await open();
  await summary.click();
  states.clickReopens = await open();
  return states;
}

const playwright = loadPlaywright();
const chromePath = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "zh-CN",
  baseURL: WEB,
  reducedMotion: "reduce",
});

const shots = [];
const evidence = {};
let injected = null;

try {
  const realReport = await fetchRealReport();
  const page = await context.newPage();
  await page.route(/\/api\/admin\/analytics(\?|$)/, (route) => {
    if (!injected) return route.continue();
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(injected) });
  });

  await page.goto("/", { waitUntil: "networkidle" });
  const status = await page.evaluate(async (credentials) => {
    const response = await fetch("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    return response.status;
  }, ADMIN);
  if (status !== 200) throw new Error(`浏览器登录失败：${status}`);

  /* ── 真实数据：核对概览分母、排行分母与展开说明 ───────────────── */
  console.log("\n真实数据核对（/api/admin/analytics）");
  await page.goto("/admin", { waitUntil: "networkidle" });
  await page.waitForFunction((label) =>
    [...document.querySelectorAll(".adc-metric-label")].some((node) => node.textContent.trim() === label),
  RATE_LABEL);
  const real = await readDashboard(page);
  check("概览指标名", real.rate?.label, RATE_LABEL);
  check("概览值", real.rate?.value, expectedRate(realReport.overview.paidOrders, realReport.overview.productViews));
  check("概览备注", real.rate?.note, "已支付订单 ÷ 详情浏览 × 100");
  check("概览商品浏览（同一 productViews）", real.views?.value, `${decimal.format(realReport.overview.productViews)}次`);
  check("排行表头", real.headers.at(-1), SHORT_LABEL);
  check(
    "排行每行按该商品 viewCount 计算",
    real.rows.map((row) => row.at(-1)),
    realReport.products.map((item) => expectedRate(item.paidOrders, item.viewCount)),
  );
  check(
    "总览 productViews 不小于排行各商品 viewCount 之和（排行按成交额取前 10）",
    realReport.products.reduce((sum, item) => sum + item.viewCount, 0) <= realReport.overview.productViews,
    true,
  );
  check("说明标题", real.helpSummary, "指标口径说明");
  for (const phrase of [
    "已支付订单数 ÷ 商品详情浏览次数 × 100",
    "独立统计",
    "可能大于 100",
    "不是独立访客转化率",
    "暂无详情浏览数据",
  ]) {
    check(`说明包含「${phrase}」`, Boolean(real.helpText?.includes(phrase)), true);
  }
  const realToggle = await exerciseHelpToggle(page);
  check("说明默认收起", realToggle.initial, false);
  check("键盘 Enter 展开", realToggle.enterOpens, true);
  check("键盘 Space 收起", realToggle.spaceCloses, false);
  check("点击可再次展开", realToggle.clickReopens, true);
  await page.locator(".adc-kpi-help > summary").evaluate((node) => node.blur());
  evidence.real = {
    overview: {
      paidOrders: realReport.overview.paidOrders,
      productViews: realReport.overview.productViews,
      conversionPct: realReport.overview.conversionPct,
    },
    products: realReport.products.map((item) => ({
      title: item.title,
      paidOrders: item.paidOrders,
      viewCount: item.viewCount,
      conversionPct: item.conversionPct,
    })),
    displayed: real,
    toggle: realToggle,
  };
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({
    path: join(outDir, "admin-dashboard-1440x900-explained.png"),
    fullPage: true,
    animations: "disabled",
  });
  shots.push("admin-dashboard-1440x900-explained.png");
  await page.locator(".adc-kpi-board").screenshot({
    path: join(outDir, "admin-kpi-board-explained.png"),
    animations: "disabled",
  });
  shots.push("admin-kpi-board-explained.png");

  /* ── 拦截注入：200 / 0 / 无分母三组数据 ──────────────────────── */
  const cases = [
    { name: "200", caption: "2 笔支付 / 1 次详情浏览", paidOrders: 2, viewCount: 1, expected: "200 笔", note: "已支付订单 ÷ 详情浏览 × 100", file: "admin-metric-injected-200.png" },
    { name: "0", caption: "0 笔支付 / 5 次详情浏览", paidOrders: 0, viewCount: 5, expected: "0 笔", note: "已支付订单 ÷ 详情浏览 × 100", file: "admin-metric-injected-0.png" },
    { name: "no-views", caption: "3 笔支付 / 0 次详情浏览", paidOrders: 3, viewCount: 0, expected: "—", note: "暂无详情浏览数据", file: "admin-metric-injected-no-views.png" },
  ];

  console.log("\n拦截验证（page.route 伪造 /api/admin/analytics，非真实数据）");
  evidence.cases = [];
  for (const item of cases) {
    injected = withRate(realReport, item.paidOrders, item.viewCount);
    await page.goto("/admin", { waitUntil: "networkidle" });
    await page.waitForFunction((label) =>
      [...document.querySelectorAll(".adc-metric-label")].some((node) => node.textContent.trim() === label),
    RATE_LABEL);
    const data = await readDashboard(page);
    console.log(`  ${item.caption} → 期望 ${item.expected}`);
    check(`[${item.name}] 概览值`, data.rate?.value, item.expected);
    check(`[${item.name}] 概览备注`, data.rate?.note, item.note);
    check(`[${item.name}] 商品浏览分母`, data.views?.value, `${decimal.format(item.viewCount)}次`);
    check(`[${item.name}] 排行表头`, data.headers.at(-1), SHORT_LABEL);
    check(
      `[${item.name}] 排行全部商品行`,
      data.rows.map((row) => row.at(-1)),
      data.rows.map(() => item.expected),
    );
    check(`[${item.name}] 值不含百分号`, data.rate?.value?.includes("%") ?? true, false);
    const toggle = await exerciseHelpToggle(page);
    check(`[${item.name}] 键盘可展开说明`, toggle.enterOpens, true);
    await page.locator(".adc-kpi-help > summary").evaluate((node) => node.blur());
    evidence.cases.push({ caption: item.caption, paidOrders: item.paidOrders, viewCount: item.viewCount, displayed: data, toggle });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(outDir, item.file), fullPage: true, animations: "disabled" });
    shots.push(item.file);
  }

  await writeFile(
    join(outDir, "metric-verification.json"),
    JSON.stringify(
      {
        kind: "interception-verification",
        note: "injected 三组数据由 Playwright page.route 伪造 /api/admin/analytics 注入，不是真实经营数据；real 段为真实接口数据核对。",
        web: WEB,
        api: API,
        generatedAt: new Date().toISOString(),
        shots,
        checks: results,
        failures,
        ...evidence,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}

console.log(
  `\n检查 ${results.length} 项，失败 ${failures.length} 项；截图 ${shots.length} 张 → ${outDir}`,
);
if (failures.length) {
  console.error(JSON.stringify(failures, null, 2));
  process.exitCode = 1;
}
