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
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const only = new Set(
  (process.argv.find((value) => value.startsWith("--only=")) ?? "")
    .slice("--only=".length)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const step = (name) => !only.size || only.has(name);

/**
 * 每次运行都按「环境 / 批次 / 时间」分目录保存，避免覆盖第二轮基线和同批次的重跑。
 * 用例 ID 取检查名开头的 T<n>，汇总时按用例去重，失败与未执行分开列。
 */
const DECLARED_CASES = [
  ["T1", "目录来源与筛选保留、规格数量合计恢复、关闭与返回键"],
  ["T2", "中文关键词与多条件目录回跳"],
  ["T3", "登录回跳时原规格售罄"],
  ["T4", "关闭弹窗后的过期响应"],
  ["T5", "注册后回跳同一件商品"],
  ["T6", "一次明确确认只写一次"],
  ["T7", "首页白点回跳"],
  ["T8", "详情页加入购物袋回跳"],
  ["T9", "弹窗：失效规格不自动换色"],
  ["T10", "详情：失效规格不自动换色"],
  ["T11", "库存减少保留顾客修改"],
  ["T12", "登录、注册与详情路径的成功反馈"],
  ["T13", "业务参数与锚点保留"],
  ["T14", "触发入口与焦点归还"],
  ["T15", "失败重试、双击与迟到响应"],
];
const ENV_NAME = process.env.QA_ENV ?? `web-${new URL(WEB).port || "default"}`;
const BATCH = process.env.QA_BATCH ?? (only.size ? [...only].sort().join("+") : "all");
const outRoot = resolve(repo, arg("out", "docs/qa/artifacts/round3/quickshop"));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(outRoot, ENV_NAME, BATCH, stamp);
await mkdir(outDir, { recursive: true });
const commit = (() => {
  try {
    return execSync("git rev-parse HEAD", { cwd: repo, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
})();
const dirty = (() => {
  try {
    return execSync("git status --porcelain", { cwd: repo, encoding: "utf8" }).trim().length > 0;
  } catch {
    return null;
  }
})();
const startedAt = new Date().toISOString();

async function filesUnder(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const target = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(target)));
    else files.push(target);
  }
  return files;
}

/** 读取历史上所有 report.json，按用例取最近一次运行的结论，列出未执行项。 */
async function summarize() {
  const reports = [];
  for (const file of await filesUnder(outRoot)) {
    if (!file.endsWith("report.json")) continue;
    try {
      reports.push({ file, ...JSON.parse(await readFile(file, "utf8")) });
    } catch {
      /* 损坏的报告不参与汇总 */
    }
  }
  reports.sort((left, right) => String(left.finishedAt ?? "").localeCompare(String(right.finishedAt ?? "")));
  const byCase = new Map();
  for (const report of reports) {
    const cases = new Map();
    for (const result of report.results ?? []) {
      const caseId = result.caseId ?? String(result.name ?? "").match(/^(T\d+|R\d+)/)?.[1];
      if (!caseId) continue;
      const entry = cases.get(caseId) ?? { caseId, ok: true, checks: 0, failed: [] };
      entry.checks += 1;
      if (!result.ok) {
        entry.ok = false;
        entry.failed.push(result.name);
      }
      cases.set(caseId, entry);
    }
    for (const [caseId, entry] of cases) {
      byCase.set(caseId, {
        ...entry,
        env: report.env,
        batch: report.batch,
        commit: report.commit,
        finishedAt: report.finishedAt,
      });
    }
  }
  const summary = DECLARED_CASES.map(([caseId, title]) => {
    const hit = byCase.get(caseId);
    return {
      caseId,
      title,
      status: !hit ? "未执行" : hit.ok ? "通过" : "失败",
      checks: hit?.checks ?? 0,
      failed: hit?.failed ?? [],
      env: hit?.env ?? null,
      batch: hit?.batch ?? null,
      commit: hit?.commit ?? null,
      finishedAt: hit?.finishedAt ?? null,
    };
  });
  const payload = { generatedAt: new Date().toISOString(), runs: reports.length, summary };
  await writeFile(join(outRoot, "summary.json"), JSON.stringify(payload, null, 2));
  console.log(`汇总 ${reports.length} 份报告 → ${join(outRoot, "summary.json")}`);
  for (const row of summary) {
    console.log(`${row.status === "通过" ? "✓" : row.status === "失败" ? "✗" : "·"} ${row.caseId} ${row.title}${row.checks ? `（${row.checks} 项）` : ""}${row.failed.length ? `：${row.failed.join("；")}` : ""}`);
  }
  const missing = summary.filter((row) => row.status === "未执行");
  if (missing.length) console.log(`未执行：${missing.map((row) => row.caseId).join("、")}`);
}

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

if (process.argv.includes("--summary")) {
  await summarize();
  process.exit(0);
}

const playwright = loadPlaywright();
const chromePath = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BUYER = {
  email: process.env.QA_BUYER_EMAIL ?? "buyer@luomu.demo",
  password: process.env.QA_BUYER_PASSWORD ?? "LuoMu@Buyer2026",
};
// 商品与规格 ID 一律从当前数据取，不写死演示库的自增值。
const LAMP = { title: "晨光调光台灯", spec: "米白", id: 0, skuId: 0, skus: [] };
const CUP = { title: "白釉手冲咖啡杯", id: 0, skuId: 0, skus: [] };

async function resolveProduct(target) {
  const list = await fetch(`${WEB}/api/catalog/products?keyword=${encodeURIComponent(target.title)}&pageSize=8`);
  const payload = await list.json();
  const hit = payload.items?.find((item) => item.title === target.title) ?? payload.items?.[0];
  if (!hit) throw new Error(`当前数据里找不到${target.title}，无法运行快捷选购测试。`);
  target.id = hit.id;
  target.skus = (await (await fetch(`${WEB}/api/catalog/products/${hit.id}`)).json()).skus ?? [];
  return target;
}

async function resolveLamp() {
  await resolveProduct(LAMP);
  const sku = LAMP.skus.find((option) => option.specSummary === LAMP.spec) ?? LAMP.skus[0];
  if (!sku) throw new Error(`${LAMP.title} 没有规格，无法运行快捷选购测试。`);
  LAMP.skuId = sku.id;
  LAMP.sku = sku;
  LAMP.other =
    LAMP.skus.find((option) => option.id !== sku.id && option.stock > 0) ??
    LAMP.skus.find((option) => option.id !== sku.id);
  LAMP.dark = LAMP.skus.find((option) => option.specSummary.includes("墨黑"));
  await resolveProduct(CUP);
  CUP.skuId = CUP.skus.find((option) => option.stock > 0)?.id ?? CUP.skus[0]?.id;
  console.log(`  · 当前数据：${LAMP.title} id=${LAMP.id}，${LAMP.spec} sku=${LAMP.skuId}；${CUP.title} id=${CUP.id} sku=${CUP.skuId}`);
}

const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });
const results = [];
const shots = [];

function check(name, ok, detail) {
  const caseId = name.match(/^(T\d+|R\d+)/)?.[1] ?? "T0";
  results.push({ caseId, name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`  ${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function makePage(options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
    ...options,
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

/** 统计写请求次数与正文：只记录，不拦截。 */
function watchCartWrites(page) {
  const counter = { posts: 0, urls: [], bodies: [] };
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/cart\/items(?:\?|$)/.test(request.url())) {
      counter.posts += 1;
      counter.urls.push(request.url());
      try {
        counter.bodies.push(request.postDataJSON());
      } catch {
        counter.bodies.push(null);
      }
    }
  });
  return counter;
}

/** 只改指定商品的规格库存，其它字段保持接口原样。 */
function stockHandler(productId, stockById) {
  return async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path !== `/api/catalog/products/${productId}`) return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.skus = (body.skus ?? []).map((sku) =>
      stockById[sku.id] === undefined ? sku : { ...sku, stock: stockById[sku.id] },
    );
    return route.fulfill({ response, json: body });
  };
}

async function cartBadge(page) {
  const label = await page.locator(".lm-bag-link").first().getAttribute("aria-label").catch(() => null);
  return Number(label?.match(/(\d+) 件/)?.[1] ?? 0);
}

const cny = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const money = (cents) => cny.format(cents / 100).replace("CN¥", "¥");

const PRODUCT_ROUTE = "**/api/catalog/products/*";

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
    const confirm = document.querySelector(".quick-shop .lm-confirm-qty");
    return {
      open: Boolean(dialog?.open),
      title: dialog?.querySelector("h2")?.textContent?.trim() ?? null,
      detailHref: dialog?.querySelector(".quick-info a")?.getAttribute("href") ?? null,
      selectedSpec: selected?.textContent?.trim() ?? null,
      quantity: input?.value ?? null,
      quantityPresent: Boolean(input),
      total: total?.textContent?.trim() ?? null,
      status,
      primaryLabel: primary?.textContent?.trim() ?? null,
      primaryDisabled: primary?.disabled ?? null,
      confirm: confirm?.textContent?.trim() ?? null,
      notice: document.querySelector(".quick-shop .lm-restore-note")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      error: document.querySelector(".quick-shop .lm-feedback.error")?.textContent?.trim() ?? null,
      photoNote: document.querySelector(".quick-photo-note")?.textContent?.trim() ?? null,
    };
  });
}

async function readDetail(page) {
  return page.evaluate(() => {
    const selected = [...document.querySelectorAll(".dtl-spec")].find(
      (node) => node.getAttribute("aria-pressed") === "true",
    );
    const notice = document.querySelector(".dtl-restore");
    return {
      selectedSpec: selected?.querySelector(".dtl-spec-name")?.textContent?.trim() ?? null,
      quantity: document.querySelector(".dtl-qty .lm-qty input")?.value ?? null,
      notice: notice?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      noticeTone: notice?.getAttribute("data-tone") ?? null,
      confirm: notice?.querySelector(".lm-confirm-qty")?.textContent?.trim() ?? null,
      subtotal: document.querySelector(".dtl-subtotal strong")?.textContent?.trim() ?? null,
      buybarTotal: document.querySelector(".dtl-buybar-price strong")?.textContent?.trim() ?? null,
      photoNote: document.querySelector(".dtl-photo-note")?.textContent?.trim() ?? null,
      price: document.querySelector(".dtl-price")?.textContent?.trim() ?? null,
      stock: document.querySelector(".dtl-stock")?.textContent?.trim() ?? null,
      addDisabled: document.querySelector(".dtl-add-cart")?.disabled ?? null,
      url: location.pathname + location.search + location.hash,
    };
  });
}

async function added(page, scope = ".quick-shop") {
  await page.locator(`${scope} a:has-text("查看购物袋")`).waitFor({ state: "visible", timeout: 15_000 });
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
    const detailView = await readDetail(page);
    check("T3 详情页对售罄规格给出说明", /售罄|不可用/.test(detailView.notice ?? ""), detailView.notice);
    check(
      "T3 详情页不自动选中其它规格",
      !detailView.selectedSpec && !detailView.subtotal,
      `${detailView.selectedSpec ?? "(未选)"} / ${detailView.subtotal ?? "(无合计)"}`,
    );
    const detailWrites = writes.posts;
    check("T3 详情页恢复不自动加购", detailWrites === 0, `POST ${detailWrites}`);
    await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(600);
    const modal = await readModal(page);
    check("T3 目录弹窗说明原规格已售罄", modal.status.join(" ").includes("售罄"), modal.status.join(" | "));
    check(
      "T3 售罄时不选中其它规格或数量",
      !modal.selectedSpec && !modal.quantityPresent && !modal.total,
      `${modal.selectedSpec ?? "(未选)"} / ${modal.quantity ?? "(无数量)"} / ${modal.total ?? "(无合计)"}`,
    );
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
    const badgeBefore = await cartBadge(page);
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await added(page);
    await page.waitForTimeout(350);
    const afterAdd = (await readModal(page)).status.join(" ");
    check("T5 注册后加购显示成功与查看购物袋", /已加入购物袋/.test(afterAdd) && (await page.locator('.quick-shop a:has-text("查看购物袋")').count()) === 1, afterAdd);
    check(
      "T5 注册路径只写一次且规格数量一致",
      writes.posts === 1 &&
        writes.bodies[0]?.skuId === LAMP.skuId &&
        writes.bodies[0]?.quantity === 2,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[0] ?? null)}`,
    );
    check(
      "T5 注册路径成功后清理选购参数并刷新角标",
      !new URL(page.url()).searchParams.has("pick") && (await cartBadge(page)) === badgeBefore + 2,
      `${page.url()} / 角标 ${badgeBefore} → ${await cartBadge(page)}`,
    );
    await shot(page, "t5-register-restored");
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    check(
      "T5 刷新后不重开弹窗也不重复加购",
      (await page.locator("dialog.lm-modal").count()) === 0 && writes.posts === 1,
      `POST ${writes.posts}`,
    );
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
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    const badgeBefore = await cartBadge(page);
    const button = page.locator(".quick-shop > button.lm-btn.primary");
    // 同一个任务里触发两次 click：第二次必须被提交中的互斥挡住，不会因按钮换成链接而导航。
    await button.evaluate((node) => {
      node.click();
      node.click();
    });
    await added(page);
    await page.waitForTimeout(500);
    const success = (await readModal(page)).status.join(" ");
    check("T6 快速双击只提交一次加购", writes.posts === 1, `POST ${writes.posts}`);
    check(
      "T6 成功反馈包含已加入与查看购物袋",
      /已加入购物袋/.test(success) &&
        (await page.locator('.quick-shop a:has-text("查看购物袋")').count()) === 1 &&
        (await page.locator(".quick-shop > button.lm-btn.primary").count()) === 0,
      success,
    );
    check(
      "T6 成功请求正文与选择一致并刷新角标",
      writes.bodies[0]?.skuId === LAMP.skuId &&
        writes.bodies[0]?.quantity === 1 &&
        (await cartBadge(page)) === badgeBefore + 1,
      `${JSON.stringify(writes.bodies[0] ?? null)} / 角标 ${badgeBefore} → ${await cartBadge(page)}`,
    );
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
    const badgeBefore = await cartBadge(page);
    await page.locator(".dtl-add-cart").click();
    await page.locator(".lm-feedback.notice").first().waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(350);
    const success = await page.locator(".lm-feedback.notice").first().textContent();
    check("T8 详情页加购显示成功反馈", /已加入购物袋/.test(success ?? ""), success);
    check(
      "T8 详情页成功后可查看购物袋",
      (await page.locator('.dtl-purchase a:has-text("查看购物袋")').count()) === 1,
    );
    check(
      "T8 详情页一次加购只写一次且正文一致",
      writes.posts === 1 &&
        writes.bodies[0]?.skuId === LAMP.dark?.id &&
        writes.bodies[0]?.quantity === 1 &&
        (await cartBadge(page)) === badgeBefore + 1,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[0] ?? null)} / 角标 ${badgeBefore} → ${await cartBadge(page)}`,
    );
    await shot(page, "t8-detail-restored");
    await context.close();
  }

  /* ── T9 弹窗回跳：失效规格不自动换色、不虚报恢复 ─────────────── */
  if (step("T9")) {
    console.log("T9 · 弹窗：失效规格不自动换色");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await loginByApi(page);

    await page.route(PRODUCT_ROUTE, stockHandler(LAMP.id, { [LAMP.skuId]: 0 }));
    await page.goto(
      `/products?topic=desk&sort=price_asc&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`,
      { waitUntil: "networkidle" },
    );
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(550);
    const soldOut = await readModal(page);
    check(
      "T9 原规格售罄时没有自动选中其它颜色",
      !soldOut.selectedSpec,
      soldOut.selectedSpec ?? "(未选)",
    );
    check(
      "T9 说明原规格售罄并给出改选路径",
      /售罄/.test(soldOut.status.join(" ")) && /改选/.test(soldOut.status.join(" ")),
      soldOut.status.join(" | "),
    );
    check(
      "T9 不展示替代颜色的数量与合计",
      !soldOut.quantityPresent && !soldOut.total,
      `${soldOut.quantity ?? "(无数量)"} / ${soldOut.total ?? "(无合计)"}`,
    );
    check("T9 售罄时加购入口不可用", soldOut.primaryDisabled === true, String(soldOut.primaryDisabled));
    await shot(page, "t9-no-fallback-color");
    const addButton = page.locator(".quick-shop > .lm-btn.primary");
    if (await addButton.isEnabled().catch(() => false)) await addButton.click();
    await page.waitForTimeout(450);
    check(
      "T9 改选前试点购买入口不写请求也不结算",
      writes.posts === 0 && new URL(page.url()).pathname !== "/checkout",
      `POST ${writes.posts} / ${page.url()}`,
    );
    check("T9 存在可改选的在售规格", (LAMP.other?.stock ?? 0) > 0, LAMP.other?.specSummary);
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.other.specSummary}")`).click();
    const picked = await readModal(page);
    check(
      "T9 主动改选后才出现该颜色的数量与合计",
      (picked.selectedSpec ?? "").includes(LAMP.other.specSummary) &&
        picked.quantity === "1" &&
        /^合计 ¥/.test(picked.total ?? ""),
      `${picked.selectedSpec} × ${picked.quantity} / ${picked.total}`,
    );
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await added(page);
    check(
      "T9 改选后只提交所选颜色与数量",
      writes.posts === 1 &&
        writes.bodies[0]?.skuId === LAMP.other.id &&
        writes.bodies[0]?.quantity === 1,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[0] ?? null)}`,
    );
    await page.unroute(PRODUCT_ROUTE);

    // 不存在的规格
    await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=999999&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(400);
    const missing = await readModal(page);
    check(
      "T9 不存在的规格不预选颜色",
      !missing.selectedSpec && /不可用|重新选择/.test(missing.status.join(" ")),
      `${missing.selectedSpec ?? "(未选)"} / ${missing.status.join(" | ")}`,
    );
    check("T9 不存在的规格不写请求", writes.posts === 1, `POST ${writes.posts}`);

    // 属于其它商品的规格
    await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=${CUP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(400);
    const foreign = await readModal(page);
    check(
      "T9 其它商品的规格不预选颜色",
      !foreign.selectedSpec && /不可用|重新选择|不属于/.test(foreign.status.join(" ")),
      `${foreign.selectedSpec ?? "(未选)"} / ${foreign.status.join(" | ")}`,
    );
    check("T9 其它商品的规格不写请求", writes.posts === 1, `POST ${writes.posts}`);

    // 非法数量：不静默改成默认值后宣称已恢复
    let expectedWrites = writes.posts;
    for (const qty of ["0", "1000", "1.5", "abc"]) {
      await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=${qty}`, {
        waitUntil: "networkidle",
      });
      await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
      await page.waitForTimeout(350);
      const invalidQty = await readModal(page);
      check(
        `T9 非法数量 ${qty} 不虚报已恢复`,
        !invalidQty.status.join(" ").includes("已恢复登录前的选择"),
        invalidQty.status.join(" | "),
      );
      if (qty === "1000") {
        check(
          "T9 非法数量保留规格并要求确认",
          (invalidQty.selectedSpec ?? "").includes(LAMP.spec) &&
            Boolean(invalidQty.confirm) &&
            invalidQty.primaryDisabled === true,
          `${invalidQty.selectedSpec} / 确认：${invalidQty.confirm} / 禁用：${invalidQty.primaryDisabled}`,
        );
        await page.locator(".quick-shop .lm-confirm-qty").click();
        await page.waitForTimeout(150);
        await page.locator(".quick-shop > .lm-btn.primary").click();
        await added(page);
        check(
          "T9 确认调整后的数量只提交一次",
          writes.posts === 2 && writes.bodies[1]?.quantity === 1,
          `POST ${writes.posts} / ${JSON.stringify(writes.bodies[1] ?? null)}`,
        );
        expectedWrites = writes.posts;
      } else {
        check(
          `T9 非法数量 ${qty} 不发出写请求`,
          !invalidQty.primaryDisabled ? false : writes.posts === expectedWrites,
          `POST ${writes.posts}（期望保持 ${expectedWrites}）`,
        );
      }
    }

    // 只带商品：保留普通打开方式，不宣称恢复
    await page.goto(`/products?topic=desk&pick=${LAMP.id}`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(400);
    const plain = await readModal(page);
    check(
      "T9 只带商品时按普通打开并可选购",
      Boolean(plain.selectedSpec) &&
        Boolean(plain.quantity) &&
        !plain.status.join(" ").includes("已恢复登录前的选择"),
      `${plain.selectedSpec} × ${plain.quantity} / ${plain.status.join(" | ")}`,
    );

    // 全部售罄
    await page.route(PRODUCT_ROUTE, stockHandler(LAMP.id, Object.fromEntries(LAMP.skus.map((sku) => [sku.id, 0]))));
    await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(450);
    const allOut = await readModal(page);
    check(
      "T9 全部售罄时明确展示暂时售罄",
      /暂时售罄/.test(allOut.status.join(" ")) && /暂时售罄/.test(allOut.primaryLabel ?? ""),
      `${allOut.status.join(" | ")} / ${allOut.primaryLabel}`,
    );
    check(
      "T9 全部售罄时不预选也不写请求",
      !allOut.selectedSpec && !allOut.quantityPresent && writes.posts === expectedWrites,
      `${allOut.selectedSpec ?? "(未选)"} / POST ${writes.posts}`,
    );
    await shot(page, "t9-all-soldout");
    check("T9 非法 pick 不打开弹窗", await (async () => {
      await page.goto(`/products?topic=desk&pick=abc&sku=1&qty=1`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      return (await page.locator("dialog.lm-modal").count()) === 0 && writes.posts === expectedWrites;
    })(), `POST ${writes.posts}`);
    await context.close();
  }

  /* ── T10 详情回跳：与弹窗同一套恢复判定 ───────────────────────── */
  if (step("T10")) {
    console.log("T10 · 详情：失效规格不自动换色");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products", { waitUntil: "networkidle" });
    await loginByApi(page);
    await page.route(PRODUCT_ROUTE, stockHandler(LAMP.id, { [LAMP.skuId]: 0 }));
    await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    const soldOut = await readDetail(page);
    check(
      "T10 详情页原规格售罄时不自动换色",
      !soldOut.selectedSpec && /售罄/.test(soldOut.notice ?? ""),
      `${soldOut.selectedSpec ?? "(未选)"} / ${soldOut.notice}`,
    );
    check(
      "T10 详情页不展示替代颜色合计与固定栏金额",
      !soldOut.subtotal && soldOut.buybarTotal === "—",
      `${soldOut.subtotal ?? "(无合计)"} / ${soldOut.buybarTotal}`,
    );
    for (const selector of [".dtl-buy-now", ".dtl-add-cart"]) {
      const button = page.locator(selector);
      if (await button.isVisible().catch(() => false)) await button.click();
    }
    await page.waitForTimeout(450);
    check(
      "T10 改选前点击详情购买入口不写请求也不结算",
      writes.posts === 0 && new URL(page.url()).pathname === `/products/${LAMP.id}`,
      `POST ${writes.posts} / ${page.url()}`,
    );
    await page.locator(`.dtl-spec:has-text("${LAMP.other.specSummary}")`).click();
    const picked = await readDetail(page);
    check(
      "T10 主动改选后详情显示该颜色数量与合计",
      (picked.selectedSpec ?? "").includes(LAMP.other.specSummary) &&
        picked.quantity === "1" &&
        /^¥/.test(picked.subtotal ?? ""),
      `${picked.selectedSpec} × ${picked.quantity} / ${picked.subtotal}`,
    );
    await page.locator(".dtl-add-cart").click();
    await page.locator(".lm-feedback.notice").first().waitFor({ state: "visible", timeout: 15_000 });
    check(
      "T10 改选后只提交所选颜色",
      writes.posts === 1 &&
        writes.bodies[0]?.skuId === LAMP.other.id &&
        writes.bodies[0]?.quantity === 1,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[0] ?? null)}`,
    );
    await page.unroute(PRODUCT_ROUTE);

    // 其它商品的规格
    await page.goto(`/products/${LAMP.id}?pick=${CUP.id}&sku=${CUP.skuId}&qty=1`, { waitUntil: "networkidle" });
    await page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(450);
    const foreign = await readDetail(page);
    check(
      "T10 其它商品的回跳不套用到当前商品",
      !foreign.selectedSpec && /不一致|重新选择/.test(foreign.notice ?? ""),
      `${foreign.selectedSpec ?? "(未选)"} / ${foreign.notice}`,
    );
    check("T10 其它商品的回跳不写请求", writes.posts === 1, `POST ${writes.posts}`);

    // 非法数量
    await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=1000`, { waitUntil: "networkidle" });
    await page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(450);
    const invalidQty = await readDetail(page);
    check(
      "T10 非法数量不虚报恢复并要求确认",
      (invalidQty.selectedSpec ?? "").includes(LAMP.spec) &&
        !(invalidQty.notice ?? "").includes("已恢复登录前的选择") &&
        Boolean(invalidQty.confirm),
      `${invalidQty.selectedSpec} / ${invalidQty.notice} / ${invalidQty.confirm}`,
    );
    await page.locator(".dtl-add-cart").click();
    await page.waitForTimeout(400);
    check(
      "T10 数量未确认前详情不写请求",
      writes.posts === 1,
      `POST ${writes.posts}`,
    );
    await page.locator(".dtl-restore .lm-confirm-qty").click();
    await page.locator(".dtl-add-cart").click();
    await page.locator(".lm-feedback.notice").first().waitFor({ state: "visible", timeout: 15_000 });
    check(
      "T10 确认调整后的数量只提交一次",
      writes.posts === 2 && writes.bodies[1]?.quantity === 1,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[1] ?? null)}`,
    );

    // 全部售罄
    await page.route(PRODUCT_ROUTE, stockHandler(LAMP.id, Object.fromEntries(LAMP.skus.map((sku) => [sku.id, 0]))));
    await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    const allOut = await readDetail(page);
    check(
      "T10 全部售罄时详情展示暂时售罄",
      /暂时售罄/.test(allOut.notice ?? "") && !allOut.selectedSpec,
      `${allOut.notice} / ${allOut.selectedSpec ?? "(未选)"}`,
    );
    check("T10 全部售罄时固定栏金额为空", allOut.buybarTotal === "—", allOut.buybarTotal);
    await shot(page, "t10-detail-no-fallback-color");
    await context.close();
  }

  /* ── T11 库存减少后保留顾客的修改 ───────────────────────────── */
  if (step("T11")) {
    console.log("T11 · 库存减少后保留顾客修改");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await loginByApi(page);
    await page.route(PRODUCT_ROUTE, stockHandler(LAMP.id, { [LAMP.skuId]: 3 }));

    const openRestored = async () => {
      await page.goto(`/products?topic=desk&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=5`, { waitUntil: "networkidle" });
      await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
      await page.waitForTimeout(500);
      return readModal(page);
    };

    const reduced = await openRestored();
    check(
      "T11 原颜色保留并展示库存变化与调整后的数量",
      (reduced.selectedSpec ?? "").includes(LAMP.spec) &&
        reduced.quantity === "3" &&
        /库存已减少为 3 件/.test(reduced.status.join(" ")) &&
        /数量调整为 3 件/.test(reduced.status.join(" ")),
      `${reduced.selectedSpec} × ${reduced.quantity} / ${reduced.status.join(" | ")}`,
    );
    check(
      "T11 调整后的数量有明确确认入口",
      /确认数量 3 件/.test(reduced.confirm ?? "") && reduced.primaryDisabled === true,
      `${reduced.confirm} / 禁用：${reduced.primaryDisabled}`,
    );
    await shot(page, "t11-modal-stock-reduced");
    check(
      "T11 调整后合计按 3 件计算",
      reduced.total === `合计 ${money(3 * LAMP.sku.priceCents)}`,
      `${reduced.total} / 期望 合计 ${money(3 * LAMP.sku.priceCents)}`,
    );
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    const repeated = await readModal(page);
    check(
      "T11 重复点击同一颜色保持调整后的数量",
      repeated.quantity === "3",
      repeated.quantity,
    );
    const qtyInput = page.locator(".quick-quantity .lm-qty input");
    await qtyInput.fill("2");
    await qtyInput.press("Enter");
    const edited = await readModal(page);
    check(
      "T11 主动改为 2 件后提示消失、合计同步",
      !edited.status.join(" ").includes("库存已减少") &&
        edited.quantity === "2" &&
        edited.total === `合计 ${money(2 * LAMP.sku.priceCents)}`,
      `${edited.status.join(" | ")} / ${edited.quantity} / ${edited.total}`,
    );
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await added(page);
    check(
      "T11 弹窗按顾客修改后的 2 件提交",
      writes.posts === 1 &&
        writes.bodies[0]?.skuId === LAMP.skuId &&
        writes.bodies[0]?.quantity === 2,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[0] ?? null)}`,
    );

    const confirmed = await openRestored();
    await page.locator(".quick-shop .lm-confirm-qty").click();
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await added(page);
    check(
      "T11 弹窗直接确认调整后的 3 件",
      writes.posts === 2 &&
        writes.bodies[1]?.skuId === LAMP.skuId &&
        writes.bodies[1]?.quantity === 3,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[1] ?? null)}`,
    );

    // 详情页：同一套判定与数量保留
    const openDetail = async () => {
      await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=5`, { waitUntil: "networkidle" });
      await page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
      await page.waitForTimeout(500);
      return readDetail(page);
    };
    const detailReduced = await openDetail();
    check(
      "T11 详情页保留原颜色并展示调整后的 3 件",
      (detailReduced.selectedSpec ?? "").includes(LAMP.spec) &&
        detailReduced.quantity === "3" &&
        /库存已减少为 3 件/.test(detailReduced.notice ?? "") &&
        detailReduced.subtotal === money(3 * LAMP.sku.priceCents),
      `${detailReduced.selectedSpec} × ${detailReduced.quantity} / ${detailReduced.subtotal}`,
    );
    await shot(page, "t11-detail-stock-reduced");
    await page.locator(`.dtl-spec:has-text("${LAMP.spec}")`).click();
    check(
      "T11 详情页重复点击同一颜色不把数量重置成 1",
      (await readDetail(page)).quantity === "3",
      (await readDetail(page)).quantity,
    );
    await page.locator(".dtl-qty .lm-qty input").fill("2");
    await page.locator(".dtl-add-cart").click();
    await page.locator(".lm-feedback.notice").first().waitFor({ state: "visible", timeout: 15_000 });
    check(
      "T11 详情页按顾客修改后的 2 件计价与提交",
      writes.posts === 3 && writes.bodies[2]?.quantity === 2,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[2] ?? null)}`,
    );
    const detailConfirmed = await openDetail();
    check(
      "T11 详情页调整后合计先按 3 件展示",
      detailConfirmed.subtotal === money(3 * LAMP.sku.priceCents),
      detailConfirmed.subtotal,
    );
    await page.locator(".dtl-restore .lm-confirm-qty").click();
    await page.locator(".dtl-add-cart").click();
    await page.locator(".lm-feedback.notice").first().waitFor({ state: "visible", timeout: 15_000 });
    check(
      "T11 详情页直接确认调整后的 3 件",
      writes.posts === 4 && writes.bodies[3]?.quantity === 3,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[3] ?? null)}`,
    );
    await context.close();

    // 触屏：输入框未失焦时直接点购买，仍要读到最终值
    const touch = await makePage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const touchWrites = watchCartWrites(touch.page);
    await touch.page.goto(`/products/${LAMP.id}`, { waitUntil: "networkidle" });
    await loginByApi(touch.page);
    await touch.page.route(PRODUCT_ROUTE, stockHandler(LAMP.id, { [LAMP.skuId]: 3 }));
    await touch.page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=5`, { waitUntil: "networkidle" });
    await touch.page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
    await touch.page.waitForTimeout(450);
    await touch.page.locator(".dtl-qty .lm-qty input").fill("2");
    await touch.page.locator(".dtl-buybar-add").tap();
    await touch.page.locator(".lm-feedback.notice").first().waitFor({ state: "visible", timeout: 15_000 });
    check(
      "T11 触屏未失焦直接购买仍提交 2 件",
      touchWrites.posts === 1 && touchWrites.bodies[0]?.quantity === 2,
      `POST ${touchWrites.posts} / ${JSON.stringify(touchWrites.bodies[0] ?? null)}`,
    );
    await touch.context.close();
  }

  /* ── T12 登录回跳后的成功反馈与入口记忆 ─────────────────────── */
  if (step("T12")) {
    console.log("T12 · 登录回跳后加购保留成功反馈");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/", { waitUntil: "networkidle" });
    const shelfPlus = page
      .locator(".home-item")
      .filter({ hasText: LAMP.title })
      .locator(".home-item-info button");
    await shelfPlus.scrollIntoViewIfNeeded();
    await shelfPlus.click();
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    await page.locator(".quick-quantity .lm-qty input").fill("2");
    await page.locator(".quick-quantity .lm-qty input").press("Enter");
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForURL((target) => target.pathname === "/login", { timeout: 15_000 });
    await loginByForm(page);
    await page.waitForURL((target) => target.pathname === "/", { timeout: 20_000 });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(500);
    const badgeBefore = await cartBadge(page);
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.waitForTimeout(1200);
    const after = await readModal(page);
    check(
      "T12 登录回跳后加购保留弹窗与成功反馈",
      after.open && /已加入购物袋/.test(after.status.join(" ")),
      `${after.open} / ${after.status.join(" | ")}`,
    );
    check(
      "T12 登录回跳后成功提供查看购物袋与关闭入口",
      (await page.locator('.quick-shop a:has-text("查看购物袋")').count()) === 1 &&
        (await page.locator(".lm-modal-head button[aria-label=关闭]").count()) === 1,
    );
    check(
      "T12 登录回跳路径只写一次且正文一致",
      writes.posts === 1 &&
        writes.bodies[0]?.skuId === LAMP.skuId &&
        writes.bodies[0]?.quantity === 2,
      `POST ${writes.posts} / ${JSON.stringify(writes.bodies[0] ?? null)}`,
    );
    check(
      "T12 成功后立即清理选购参数并刷新角标",
      !params(page.url()).has("pick") && (await cartBadge(page)) === badgeBefore + 2,
      `${page.url()} / 角标 ${badgeBefore} → ${await cartBadge(page)}`,
    );
    await shot(page, "t12-login-return-added");
    await page.keyboard.press("Escape");
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
    const focused = await page.evaluate(() => {
      const node = document.activeElement;
      const rect = node?.getBoundingClientRect();
      return {
        entry: node?.dataset?.pickEntry ?? null,
        pickId: node?.dataset?.pickId ?? null,
        inView: Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight),
      };
    });
    check(
      "T12 关闭后焦点回到出发的自助选购按钮",
     focused.entry === "shelf-add" && focused.pickId === String(LAMP.id) && focused.inView,
      JSON.stringify(focused),
    );
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    check(
      "T12 刷新后不重开弹窗也不重复加购",
      (await page.locator("dialog.lm-modal").count()) === 0 && writes.posts === 1,
      `POST ${writes.posts}`,
    );
    await context.close();
  }

  /* ── T13 业务参数与锚点保留 ─────────────────────────────────── */
  if (step("T13")) {
    console.log("T13 · 业务参数与锚点保留");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products", { waitUntil: "networkidle" });
    await loginByApi(page);
    const hash = "#cat-topic-title";
    await page.goto(
      `/products?topic=desk&sort=price_asc&ref=a&ref=b&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=1${hash}`,
      { waitUntil: "networkidle" },
    );
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await added(page);
    await page.waitForTimeout(300);
    const afterAdd = new URL(page.url());
    check(
      "T13 成功后保留业务参数、重复参数与锚点",
      afterAdd.pathname === "/products" &&
        afterAdd.searchParams.get("topic") === "desk" &&
        afterAdd.searchParams.get("sort") === "price_asc" &&
        afterAdd.searchParams.getAll("ref").join(",") === "a,b" &&
        afterAdd.hash === hash,
      `${afterAdd.pathname}${afterAdd.search}${afterAdd.hash}`,
    );
    check(
      "T13 成功后只移除选购参数",
      !["pick", "sku", "qty"].some((key) => afterAdd.searchParams.has(key)),
      afterAdd.search,
    );
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    check(
      "T13 刷新不重开弹窗、不重复加购",
      (await page.locator("dialog.lm-modal").count()) === 0 && writes.posts === 1,
      `POST ${writes.posts}`,
    );

    await page.goto(
      `/products?topic=desk&sort=price_asc&ref=a&ref=b&pick=${LAMP.id}&sku=${LAMP.skuId}&qty=1${hash}`,
      { waitUntil: "networkidle" },
    );
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.keyboard.press("Escape");
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
    const closed = new URL(page.url());
    check(
      "T13 关闭后保留业务参数与锚点",
      closed.searchParams.get("topic") === "desk" &&
        closed.searchParams.getAll("ref").join(",") === "a,b" &&
        closed.hash === hash &&
        !closed.searchParams.has("pick"),
      `${closed.pathname}${closed.search}${closed.hash}`,
    );

    await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=1#product-scene-title`, {
      waitUntil: "networkidle",
    });
    await page.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    const detailUrl = new URL(page.url());
    check(
      "T13 详情页清理选购参数但保留锚点",
      detailUrl.hash === "#product-scene-title" &&
        !["pick", "sku", "qty"].some((key) => detailUrl.searchParams.has(key)),
      `${detailUrl.pathname}${detailUrl.search}${detailUrl.hash}`,
    );

    await page.goto(`/?pick=${LAMP.id}&sku=${LAMP.skuId}&qty=1#home-shelf-title`, { waitUntil: "networkidle" });
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.keyboard.press("Escape");
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
    const homeUrl = new URL(page.url());
    check(
      "T13 首页关闭后保留锚点并清理选购参数",
      homeUrl.pathname === "/" && homeUrl.hash === "#home-shelf-title" && !homeUrl.searchParams.has("pick"),
      `${homeUrl.pathname}${homeUrl.search}${homeUrl.hash}`,
    );
    await context.close();
  }

  /* ── T14 触发入口与焦点归还 ─────────────────────────────────── */
  if (step("T14")) {
    console.log("T14 · 白点与日常精选各自的触发入口");
    const { context, page } = await makePage();
    await page.goto("/", { waitUntil: "networkidle" });
    const pin = page.locator(`.cover-pin[data-pick-id="${LAMP.id}"]`).first();
    await pin.click();
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.keyboard.press("Escape");
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
    await page.waitForTimeout(250);
    const pinFocus = await page.evaluate(() => {
      const node = document.activeElement;
      const rect = node?.getBoundingClientRect();
      return {
        entry: node?.dataset?.pickEntry ?? null,
        pickId: node?.dataset?.pickId ?? null,
        inView: Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight),
      };
    });
    check(
      "T14 从白点打开后焦点回到同一颗白点",
      pinFocus.entry === "pin" && pinFocus.pickId === String(LAMP.id) && pinFocus.inView,
      JSON.stringify(pinFocus),
    );

    const shelfPlus = page
      .locator(".home-item")
      .filter({ hasText: LAMP.title })
      .locator(".home-item-info button");
    await shelfPlus.scrollIntoViewIfNeeded();
    await shelfPlus.click();
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.keyboard.press("Escape");
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
    await page.waitForTimeout(250);
    const shelfFocus = await page.evaluate(() => {
      const node = document.activeElement;
      const rect = node?.getBoundingClientRect();
      return {
        entry: node?.dataset?.pickEntry ?? null,
        pickId: node?.dataset?.pickId ?? null,
        inView: Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight),
      };
    });
    check(
      "T14 从日常精选打开后焦点回到加号而不是白点",
     shelfFocus.entry === "shelf-add" && shelfFocus.pickId === String(LAMP.id) && shelfFocus.inView,
      JSON.stringify(shelfFocus),
    );

    await page.goto("/", { waitUntil: "networkidle" });
    await page.locator('.cover-arrows button[aria-label="下一个场景"]').click();
    await page.waitForTimeout(300);
    const cupPin = page.locator(`.cover-pin[data-pick-id="${CUP.id}"]`).first();
    if (await cupPin.count()) {
      await cupPin.click();
      await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
      await page.keyboard.press("Escape");
      await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
      await page.waitForTimeout(250);
      const cupFocus = await page.evaluate(() => {
        const node = document.activeElement;
        return { entry: node?.dataset?.pickEntry ?? null, pickId: node?.dataset?.pickId ?? null };
      });
      check(
        "T14 非首张场景关闭后回到该场景白点",
        cupFocus.entry === "pin" && cupFocus.pickId === String(CUP.id),
        JSON.stringify(cupFocus),
      );
    } else {
      check("T14 早餐场景存在白釉杯白点", false, "当前数据没有白釉杯白点");
    }

    await page.goto("/", { waitUntil: "networkidle" });
    const more = page.locator(".home-more");
    if (await more.count()) {
      await more.click();
      await page.waitForTimeout(300);
      const batchPlus = page.locator(".home-item-info button[data-pick-id]").first();
      const batchId = await batchPlus.getAttribute("data-pick-id");
      await batchPlus.click();
      await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
      await page.keyboard.press("Escape");
      await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
      await page.waitForTimeout(250);
      const batchFocus = await page.evaluate(() => ({
        entry: document.activeElement?.dataset?.pickEntry ?? null,
        pickId: document.activeElement?.dataset?.pickId ?? null,
      }));
      check(
        "T14 换一组后关闭回到当前组入口",
       batchFocus.entry === "shelf-add" && batchFocus.pickId === batchId,
        `${JSON.stringify(batchFocus)} / 期望 ${batchId}`,
      );
    } else {
      check("T14 换一组入口存在", false, "少于 5 件商品时没有换一组");
    }
    await context.close();
  }

  /* ── T15 失败重试、迟到响应与关闭再开另一件 ─────────────────── */
  if (step("T15")) {
    console.log("T15 · 失败重试与迟到响应");
    const { context, page } = await makePage();
    const writes = watchCartWrites(page);
    await page.goto("/products?topic=desk&sort=price_asc", { waitUntil: "networkidle" });
    await loginByApi(page);
    await page.reload({ waitUntil: "networkidle" });
    await openQuickShop(page, LAMP.title);
    await page.locator(`.quick-shop .lm-sku-btn:has-text("${LAMP.spec}")`).click();
    await page.locator(".quick-quantity .lm-qty input").fill("2");
    await page.locator(".quick-quantity .lm-qty input").press("Enter");
    let attempts = 0;
    await page.route("**/api/cart/items*", async (route) => {
      attempts += 1;
      if (attempts === 1) return route.abort("failed");
      return route.continue();
    });
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.locator(".quick-shop .lm-feedback.error").waitFor({ state: "visible", timeout: 15_000 });
    const failure = await readModal(page);
    check(
      "T15 网络失败时保留颜色与数量并给出可恢复说明",
      (failure.selectedSpec ?? "").includes(LAMP.spec) &&
        failure.quantity === "2" &&
        /网络|失败|重试/.test(failure.error ?? ""),
      `${failure.selectedSpec} × ${failure.quantity} / ${failure.error}`,
    );
    check("T15 失败时没有成功反馈", (await page.locator('.quick-shop a:has-text("查看购物袋")').count()) === 0);
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await added(page);
    check(
      "T15 明确重试后只成功写入一次",
      attempts === 2 &&
        writes.posts === 2 &&
        writes.bodies[1]?.quantity === 2 &&
        writes.bodies[1]?.skuId === LAMP.skuId,
      `尝试 ${attempts} / POST ${writes.posts} / ${JSON.stringify(writes.bodies[1] ?? null)}`,
    );
    await page.unroute("**/api/cart/items*");
    await page.keyboard.press("Escape");
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });

    // 关闭后迟到的成功响应不能影响下一件商品
    await openQuickShop(page, LAMP.title);
    await page.route("**/api/cart/items*", async (route) => {
      await new Promise((done) => setTimeout(done, 1200));
      return route.continue();
    });
    const beforeLate = writes.posts;
    await page.locator(".quick-shop > .lm-btn.primary").click();
    await page.locator(".lm-modal-head button[aria-label=关闭]").click();
    await page.locator("dialog.lm-modal").waitFor({ state: "detached", timeout: 10_000 });
    const otherCard = page.locator(".lm-card").filter({ hasNotText: LAMP.title }).first();
    await otherCard.locator(".lm-card-add").click();
    await page.locator(".quick-shop").waitFor({ state: "visible", timeout: 15_000 });
    const cupBefore = await readModal(page);
    await page.waitForTimeout(1800);
    const cupAfter = await readModal(page);
    check(
      "T15 迟到响应不重开弹窗也不覆盖另一件商品",
      cupBefore.open &&
        cupAfter.open &&
        cupAfter.title === cupBefore.title &&
        (await page.locator("dialog.lm-modal").count()) === 1,
      `${cupBefore.title} → ${cupAfter.title}`,
    );
    check(
      "T15 迟到响应只计入原商品的一次请求",
      writes.posts === beforeLate + 1 && !params(page.url()).has("pick"),
      `POST ${writes.posts} / ${page.url()}`,
    );
    await context.close();
  }
} finally {
  await browser.close();
  const failed = results.filter((item) => !item.ok);
  const executed = new Set(results.map((item) => item.caseId));
  const skipped = DECLARED_CASES.filter(([caseId]) => !executed.has(caseId)).map(([caseId]) => ({
    caseId,
    reason:
      only.size && !only.has(caseId)
        ? "本次 --only 未选择"
        : caseId === "T5" && process.env.QA_SKIP_REGISTER === "1"
          ? "QA_SKIP_REGISTER=1，未创建注册账号"
          : "本批次未运行",
  }));
  const report = {
    env: ENV_NAME,
    web: WEB,
    batch: BATCH,
    commit,
    dirty,
    startedAt,
    finishedAt: new Date().toISOString(),
    only: [...only],
    counts: {
      checks: results.length,
      failed: failed.length,
      cases: executed.size,
    },
    results,
    skipped,
    shots,
    failed: failed.length,
  };
  await writeFile(join(outDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(`\n检查项 ${results.length}，失败 ${failed.length}，用例 ${executed.size}/${DECLARED_CASES.length}。截图 ${shots.length} 张 → ${outDir}`);
  if (failed.length) {
    for (const item of failed) console.log(`  - ${item.name}${item.detail ? "：" + item.detail : ""}`);
  }
  if (skipped.length) {
    console.log(`  未执行：${skipped.map((item) => `${item.caseId}（${item.reason}）`).join("；")}`);
  }
  process.exitCode = failed.length ? 1 : 0;
}
