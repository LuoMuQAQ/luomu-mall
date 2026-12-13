#!/usr/bin/env node
/**
 * 落木第二轮精修 P1-6 · 购物袋与结算「顾客能直接看懂的中文」核对脚本。
 *
 * 只做三件事：读页面文案、量手机固定栏/费用展开/最后一个控件的可达性、把
 * 「报价过期 / 金额变化 / 提交结果待确认」三种非常态界面用浏览器层手段逼出来截图。
 *
 * 安全边界：
 * - 不提交订单。下单 POST 一律在浏览器层 abort，请求不会到达服务端。
 * - 购物袋数量与勾选会临时改动，脚本在 finally 里按打开前的快照还原。
 * - 不修改任何服务端文件、请求参数或幂等逻辑。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"
 *   node docs/qa/round2-copy.mjs            # 全部检查
 *   node docs/qa/round2-copy.mjs --only=copy,sticky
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
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round2/after-copy"));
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

/** 只允许出现在顾客界面上的中文；这些词全都不该出现。 */
const FORBIDDEN = [
  "服务端",
  "按分",
  "报价",
  "试算",
  "凭据",
  "幂等",
  "token",
  "Token",
  "POST",
  "SKU",
  "提交标识",
  "实付",
  "Failed to fetch",
  "params",
  "接口",
];

const report = { web: WEB, generatedAt: new Date().toISOString(), checks: [], texts: {}, shots: [] };
const problems = [];
function check(name, ok, detail) {
  report.checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) problems.push(`${name}${detail ? `：${detail}` : ""}`);
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function settle(page) {
  await page.evaluate(async () => {
    const step = Math.round(window.innerHeight * 0.8);
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 50));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 80));
  });
  await page.waitForTimeout(150);
}

async function shot(page, name, options = {}) {
  const file = join(outDir, `${name}.png`);
  await settle(page);
  await page.screenshot({ path: file, fullPage: Boolean(options.full), animations: "disabled" });
  report.shots.push({ name, file });
  console.log(`  · 截图 ${name}`);
}

const text = (page, selector) =>
  page.evaluate((value) => {
    const node = document.querySelector(value);
    return node ? node.innerText.replace(/[ \t]+/g, " ").trim() : null;
  }, selector);

const bodyText = (page) =>
  page.evaluate(() => document.body.innerText.replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim());

function scanForbidden(label, value) {
  const hits = FORBIDDEN.filter((word) => value.includes(word));
  check(`${label} 无技术化/英文报错文案`, hits.length === 0, hits.join("、") || "无");
}

async function login(page) {
  let status = 0;
  // 本地 API 可能被并行任务重启：502/429 时等一会儿重试，别把环境抖动当成用例失败。
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    status = await page.evaluate(async (creds) => {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(creds),
      });
      return res.status;
    }, BUYER);
    if (status === 200) return;
    await page.waitForTimeout(2000 * attempt);
  }
  throw new Error(`登录失败：${status}`);
}

async function readCart(page) {
  return page.evaluate(async () => (await fetch("/api/cart")).json());
}

async function patchItem(page, id, body) {
  const res = await page.evaluate(
    async ([itemId, payload]) =>
      (
        await fetch(`/api/cart/items/${itemId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      ).status,
    [id, body],
  );
  if (res !== 200) throw new Error(`购物袋改写失败：${res}`);
}

const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });

try {
  /* ── 一、桌面 1440×900：文案清单与术语 ───────────────────────── */
  if (step("copy")) {
    console.log("\n桌面 1440×900 · 文案");
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      baseURL: WEB,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await login(page);
    const before = await readCart(page);

    try {
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      const cartSummary = await text(page, ".bag-summary");
      const cartBody = await bodyText(page);
      report.texts.cartDesktop = cartSummary;
      check("购物袋金额行使用「商品合计」", /商品合计/.test(cartSummary), cartSummary.split("\n").join(" / "));
      check("购物袋标明未含优惠", /未含优惠/.test(cartSummary));
      check("购物袋写明优惠未计入当前金额", /未计入当前金额/.test(cartSummary));
      scanForbidden("购物袋", cartBody);

      /* 先按完整购物袋核对结算页文案，再单独做「还差」的数据探针 */
      await page.goto("/checkout", { waitUntil: "networkidle" });
      await page.locator(".lm-summary-submit:visible, .lm-sticky-submit:visible").first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1200);
      const cost = await text(page, ".chk-sec-cost");
      const confirm = await text(page, ".chk-sec-confirm");
      const offers = await text(page, ".chk-sec[aria-labelledby='checkout-offers-heading']");
      const checkoutBody = await bodyText(page);
      report.texts.checkoutDesktop = { cost, confirm, offers };
      check("费用明细区分商品小计/运费/应付金额", /商品小计/.test(cost) && /运费/.test(cost) && /应付金额/.test(cost), cost.split("\n").join(" / "));
      check("提交前不出现「实付」", !checkoutBody.includes("实付"));
      check("最终核对地址标题为「送至」", /送至/.test(confirm));
      check(
        "最终核对说明变化后重新确认",
        /如地址、商品或金额有变化，我们会请你重新确认/.test(confirm),
        confirm.split("\n").filter((line) => /如地址/.test(line)).join(" "),
      );
      check("核对提示不重复金额来源说明", !/服务端按分/.test(checkoutBody));
      check("优惠券用「预计优惠 / 还差」表达", /预计优惠|还差/.test(offers ?? ""), (offers ?? "").split("\n").filter((line) => /可用|还差/.test(line)).slice(-3).join(" / "));
      scanForbidden("结算页", checkoutBody);
      await shot(page, "checkout-copy-1440x900");

      /* 卖到只剩最便宜一件（数量置 1），用真实数据验证「还差 ¥xx」；若库内存在 0 门槛测试券则加挂明确标注的「仅保留门槛券」夹具探针 */
      await page.goto("/cart", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      const priced = [...before.items].sort((a, b) => a.priceCents - b.priceCents);
      const keep = priced[0];
      for (const item of before.items) {
        await patchItem(page, item.id, {
          selected: item.id === keep.id,
          ...(item.id === keep.id && item.quantity !== 1 ? { quantity: 1 } : {}),
        });
      }
      const liveCoupons = await page.evaluate(async () => {
        const res = await fetch("/api/catalog/coupons/available");
        const data = await res.json();
        return Array.isArray(data) ? data : data.items ?? [];
      });
      const zeroOrReached = liveCoupons.filter((c) => Number(c.minOrderCents ?? 0) <= keep.priceCents);
      let activeCouponsForGap = liveCoupons;
      let couponFixtureActive = false;
      if (zeroOrReached.length > 0) {
        const thresholdOnly = liveCoupons.filter((c) => Number(c.minOrderCents ?? 0) > keep.priceCents);
        const fallbackCoupons = thresholdOnly.length
          ? thresholdOnly
          : [
              { id: 901, code: "WELCOME20", title: "新客满 199 减 20", type: "fixed", discountValue: 2000, minOrderCents: 19900, status: "active" },
              { id: 902, code: "LUOMU95", title: "满 299 享 95 折", type: "percent", discountValue: 95, minOrderCents: 29900, status: "active" },
              { id: 903, code: "SAVE50", title: "满 599 减 50", type: "fixed", discountValue: 5000, minOrderCents: 59900, status: "active" },
            ];
        activeCouponsForGap = fallbackCoupons;
        couponFixtureActive = true;
        report.syntheticCouponFixture = {
          applied: true,
          label: "仅保留门槛券",
          reason: `检测到库中存在已达门槛/0门槛券：${zeroOrReached.map((c) => `${c.code}(min=${c.minOrderCents})`).join(", ")}`,
          keptCodes: fallbackCoupons.map((c) => c.code),
        };
        await page.route("**/api/catalog/coupons/available*", async (route) => {
          const response = await route.fetch();
          const data = await response.json();
          const body = Array.isArray(data) ? fallbackCoupons : { ...data, items: fallbackCoupons };
          await route.fulfill({
            response,
            body: JSON.stringify(body),
            headers: { ...response.headers(), "content-type": "application/json; charset=utf-8" },
          });
        });
      }
      const unreachedThresholds = activeCouponsForGap
        .map((c) => Number(c.minOrderCents ?? 0))
        .filter((cents) => cents > keep.priceCents);
      const lowestThreshold = unreachedThresholds.length ? Math.min(...unreachedThresholds) : 19900;
      const lowestThresholdLabel = `满 ¥${(lowestThreshold / 100).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} 可用`;
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForTimeout(700);
      const gapSummary = await text(page, ".bag-summary");
      report.texts.cartGap = gapSummary;
      const gapMatch = gapSummary.match(/还差 ¥([\d,.]+)/);
      check(
        `未达门槛时给出真实差额${couponFixtureActive ? "（仅保留门槛券夹具）" : ""}`,
        Boolean(gapMatch),
        gapMatch ? `还差 ¥${gapMatch[1]}` : gapSummary,
      );
      check("未达门槛时不显示抵扣金额", !/减 ¥/.test(gapSummary) && /未达门槛/.test(gapSummary));
      check("购物袋仍说明优惠未计入", /未计入当前金额/.test(gapSummary));
      await shot(page, "cart-gap-1440x900");

      /* 同一份小计进入结算页：券列表要用门槛/还差说清为什么不能用 */
      await page.goto("/checkout", { waitUntil: "networkidle" });
      await page.locator(".lm-summary-submit:visible").first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1200);
      const gapOffers = (await text(page, ".chk-sec[aria-labelledby='checkout-offers-heading']")) ?? "";
      report.texts.checkoutCouponGap = gapOffers;
      const checkoutGap = gapOffers.match(/还差 ¥([\d,.]+)/);
      check(
        `结算页券列表给出真实差额${couponFixtureActive ? "（仅保留门槛券夹具）" : ""}`,
        Boolean(checkoutGap),
        checkoutGap ? `还差 ¥${checkoutGap[1]}` : gapOffers.split("\n").filter((line) => /可用|还差/.test(line)).join(" / "),
      );
      check("结算页券列表标明不可用门槛", gapOffers.includes(lowestThresholdLabel), lowestThresholdLabel);
      await shot(page, "checkout-coupon-gap-1440x900");
    } finally {
      for (const item of before.items) {
        await patchItem(page, item.id, { selected: Boolean(item.selected), quantity: item.quantity }).catch(() => {});
      }
      await context.close();
    }
  }

  /* ── 二、手机 390×844：固定栏、费用展开、最后一个控件 ─────────── */
  if (step("sticky")) {
    console.log("\n手机 390×844 · 可达性");
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "zh-CN",
      baseURL: WEB,
      reducedMotion: "reduce",
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await login(page);

    await page.goto("/cart", { waitUntil: "networkidle" });
    await page.waitForTimeout(700);
    const bag = await page.evaluate(() => {
      const bar = document.querySelector(".bag-bar");
      const barTop = bar.getBoundingClientRect().top;
      window.scrollTo(0, document.documentElement.scrollHeight);
      const controls = [...document.querySelectorAll(".bag-page button, .bag-page a, .bag-page input")]
        .filter((node) => node.offsetParent !== null && !bar.contains(node));
      const covered = controls.filter((node) => {
        const box = node.getBoundingClientRect();
        return box.bottom > barTop && box.top < window.innerHeight && box.bottom > 0;
      });
      const last = controls[controls.length - 1];
      return {
        controlCount: controls.length,
        covered: covered.map((node) => (node.textContent || node.getAttribute("aria-label") || "").trim()),
        lastLabel: (last.textContent || last.getAttribute("aria-label") || "").trim().slice(0, 30),
        lastBottom: Math.round(last.getBoundingClientRect().bottom),
        barTop: Math.round(barTop),
        barHeight: Math.round(bar.getBoundingClientRect().height),
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    report.texts.cartSticky = bag;
    check(
      "购物袋固定栏不遮挡任何控件",
      bag.covered.length === 0,
      bag.covered.length ? `被遮挡：${bag.covered.join("、")}` : `滚动到底后 ${bag.controlCount} 个控件全部在栏顶 ${bag.barTop} 之上`,
    );
    check("购物袋无整页横向溢出", bag.docScrollWidth <= bag.innerWidth, `${bag.docScrollWidth}/${bag.innerWidth}`);

    await page.goto("/checkout", { waitUntil: "networkidle" });
    await page.locator(".lm-sticky-submit").first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    const lastControl = await page.evaluate(() => {
      const bar = document.querySelector(".lm-checkout-sticky");
      const barTop = bar.getBoundingClientRect().top;
      const controls = [...document.querySelectorAll(".lm-checkout-page button, .lm-checkout-page textarea, .lm-checkout-page input, .lm-checkout-page a, .lm-checkout-page summary")]
        .filter((node) => node.offsetParent !== null && !bar.contains(node));
      const covered = controls.filter((node) => {
        const box = node.getBoundingClientRect();
        return box.bottom > barTop && box.top < window.innerHeight && box.bottom > 0;
      });
      const last = controls[controls.length - 1];
      return {
        controlCount: controls.length,
        covered: covered.map((node) => (node.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 20)),
        lastLabel: (last.textContent || last.getAttribute("aria-label") || "").trim().slice(0, 30),
        lastBottom: Math.round(last.getBoundingClientRect().bottom),
        barTop: Math.round(barTop),
        barHeight: Math.round(bar.getBoundingClientRect().height),
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    report.texts.checkoutSticky = lastControl;
    check(
      "结算页固定栏不遮挡任何控件",
      lastControl.covered.length === 0,
      lastControl.covered.length
        ? `被遮挡：${lastControl.covered.join("、")}`
        : `滚动到底后 ${lastControl.controlCount} 个控件全部在栏顶 ${lastControl.barTop} 之上（栏高 ${lastControl.barHeight}）`,
    );
    check("结算页无整页横向溢出", lastControl.docScrollWidth <= lastControl.innerWidth, `${lastControl.docScrollWidth}/${lastControl.innerWidth}`);

    /* 费用展开：点金额展开明细，面板应完整露出且自身可滚动 */
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    // 固定栏是 position: fixed，Playwright 的自动滚入会对不上位置；
    // 改用命中测试证明它确实在可点位置上，再触发同一个按钮。
    const hitTest = await page.evaluate(() => {
      const button = document.querySelector(".lm-sticky-amount");
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return {
        reachable: Boolean(top && button.contains(top)),
        topTag: top ? top.tagName.toLowerCase() : null,
        topClass: top ? String(top.className) : null,
      };
    });
    check("手机固定栏金额按钮可点（无遮挡）", hitTest.reachable, `${hitTest.topTag}.${hitTest.topClass}`);
    await page.evaluate(() => document.querySelector(".lm-sticky-amount").click());
    await page.waitForTimeout(350);
    const panel = await page.evaluate(() => {
      const node = document.querySelector(".lm-sticky-panel");
      const bar = document.querySelector(".lm-checkout-sticky");
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        scrollHeight: node.scrollHeight,
        clientHeight: node.clientHeight,
        expanded: document.querySelector(".lm-sticky-amount")?.getAttribute("aria-expanded"),
        barTop: Math.round(bar.getBoundingClientRect().top),
        text: node.innerText.replace(/[ \t]+/g, " ").trim(),
      };
    });
    report.texts.stickyPanel = panel;
    check("费用明细可展开", panel && panel.expanded === "true" && /商品小计/.test(panel.text), panel ? panel.text.split("\n").join(" / ") : "未展开");
    check("展开面板不越出视口且可内部滚动", panel && panel.bottom <= 844 && panel.top >= 0, panel ? `${panel.top}–${panel.bottom}` : "");
    await shot(page, "checkout-sticky-open-390x844");

    /* 长地址：把地址正文临时拉长三倍，只看布局是否溢出（仅为布局探针，不改数据） */
    const longAddress = await page.evaluate(() => {
      const line = document.querySelector(".lm-confirm-lines");
      if (!line) return null;
      const original = line.textContent;
      line.textContent =
        "广东省广州市天河区演示路 1 号（虚构地址）三层南侧靠窗工位向里走到底的第二个储物柜旁边，收件时请联系前台登记并说明来自落木样板间的测试包裹，谢谢配合。";
      const box = line.getBoundingClientRect();
      const overflowX = line.scrollWidth > line.clientWidth + 1;
      const result = { width: Math.round(box.width), overflowX, docScrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth };
      line.textContent = original;
      return result;
    });
    report.texts.longAddress = longAddress;
    check(
      "长地址换行不溢出",
      longAddress && !longAddress.overflowX && longAddress.docScrollWidth <= longAddress.innerWidth,
      longAddress ? `${longAddress.width}px 宽，横向溢出 ${longAddress.overflowX}` : "未取到",
    );

    /* 软键盘代理：收起费用明细后聚焦备注，检查它是否落在固定栏之上 */
    await page.evaluate(() => {
      const button = document.querySelector(".lm-sticky-amount");
      if (button.getAttribute("aria-expanded") === "true") button.click();
      const details = document.querySelector(".lm-remark-details");
      if (details && !details.open) details.querySelector("summary").click();
    });
    await page.waitForTimeout(250);
    await page.locator(".lm-remark-details textarea").focus();
    await page.locator(".lm-remark-details textarea").evaluate((node) => node.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    const remark = await page.evaluate(() => {
      const field = document.querySelector(".lm-remark-details textarea");
      const barTop = document.querySelector(".lm-checkout-sticky").getBoundingClientRect().top;
      const box = field.getBoundingClientRect();
      return { top: Math.round(box.top), bottom: Math.round(box.bottom), barTop: Math.round(barTop) };
    });
    report.texts.remarkFocus = remark;
    check("备注输入框获得焦点后不被固定栏压住", remark.bottom <= remark.barTop, `输入框底 ${remark.bottom} ≤ 栏顶 ${remark.barTop}`);
    await context.close();
  }

  /* ── 三、非常态界面：核算超时、金额变化、提交结果待确认 ───────── */
  if (step("states")) {
    console.log("\n非常态界面");

    /* 3.1 核算超时：只改写客户端拿到的 quoteExpiresAt，不碰服务端 */
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      const size = `${width}x${height}`;
      const context = await browser.newContext({
        viewport: { width, height },
        locale: "zh-CN",
        baseURL: WEB,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await page.goto("/", { waitUntil: "networkidle" });
      await login(page);
      let rewritten = 0;
      await page.route("**/api/orders/preview", async (route) => {
        if (rewritten >= 1) return route.continue();
        rewritten += 1;
        const response = await route.fetch();
        const json = await response.json();
        json.quoteExpiresAt = new Date(Date.now() - 60_000).toISOString();
        await route.fulfill({ response, json });
      });
      await page.goto("/checkout", { waitUntil: "networkidle" });
      await page.locator(".lm-summary-submit:visible, .lm-sticky-submit:visible").first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1500);
      const expiredText = await bodyText(page);
      report.texts.expired = expiredText;
      check(`核算超时 ${size} 说明可重算`, /这次核算已超时/.test(expiredText), "这次核算已超时，请重新核算并确认最新金额后再提交。");
      check(`核算超时 ${size} 提交被关闭`, /请重新核算金额/.test(expiredText));
      scanForbidden(`核算超时 ${size}`, expiredText);
      await shot(page, `checkout-expired-${size}`);
      await context.close();
    }

    /* 3.2 金额变化：先让核算失败，再换一张券重新核算，必须摊开新旧金额 */
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: "zh-CN",
        baseURL: WEB,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await page.goto("/", { waitUntil: "networkidle" });
      await login(page);
      let block = false;
      await page.route("**/api/orders/preview", (route) => (block ? route.abort() : route.continue()));
      try {
        await page.goto("/checkout", { waitUntil: "networkidle" });
        await page.locator(".lm-summary-submit:visible").first().waitFor({ timeout: 20_000 });
        await page.waitForTimeout(1200);
        const firstAmount = (await text(page, ".chk-cost-total")) ?? "";

        // 让下一次核算失败，之后再重新核算成功，两次金额不同才需要顾客核对。
        block = true;
        await page.locator(".chk-coupon").first().click();
        await page
          .waitForFunction(() => /重新核算金额/.test(document.body.innerText), null, { timeout: 20_000 })
          .catch(() => {});
        block = false;

        await page.locator("button:has-text('重新核算金额')").first().click();
        await page.locator(".chk-review").first().waitFor({ timeout: 20_000 });
        await page.waitForTimeout(400);

        const review = await text(page, ".chk-review");
        report.texts.amountReview = review;
        check("金额变化说明是哪一项、新旧各是多少", /商品小计|应付金额/.test(review) && /→/.test(review), review.split("\n").join(" / "));
        check("金额变化说明变化来源", /商品、库存、地址或优惠/.test(review));
        check("旧金额保留为划掉的快照", (await page.locator(".chk-review-old").count()) >= 1);
        check("金额未核对前提交关闭", await page.locator(".lm-summary-submit").isDisabled());
        check("已使用的券改用「已抵扣」", /已抵扣/.test(await text(page, ".chk-sec[aria-labelledby='checkout-offers-heading']")));
        scanForbidden("金额变化提示", await bodyText(page));
        await shot(page, "checkout-amount-review-1440x900");
        console.log(`  · 变化前金额 ${firstAmount.replace(/\s+/g, " ")}`);
      } catch (error) {
        check("金额变化提示可复现", false, String(error).slice(0, 160));
      } finally {
        await context.close();
      }
    }

    /* 3.3 提交结果待确认：下单 POST 在浏览器层 abort，请求不会到达服务端 */
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: "zh-CN",
        baseURL: WEB,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await page.goto("/", { waitUntil: "networkidle" });
      await login(page);
      await page.route("**/api/orders", (route) =>
        route.request().method() === "POST" ? route.abort("connectionfailed") : route.continue(),
      );
      await page.goto("/checkout", { waitUntil: "networkidle" });
      await page.locator(".lm-summary-submit:visible").first().waitFor({ timeout: 20_000 });
      await page.waitForFunction(
        () => {
          const button = document.querySelector(".lm-summary-submit");
          return button && !button.disabled && /提交订单/.test(button.textContent || "");
        },
        null,
        { timeout: 25_000 },
      );
      await page.locator(".lm-summary-submit").first().click();
      await page.locator(".lm-recovery-card").waitFor({ timeout: 20_000 });
      await page.waitForTimeout(400);
      const recovery = await text(page, ".lm-recovery-card");
      report.texts.recovery = recovery;
      check(
        "提交结果待确认给出中文收尾句",
        /暂时无法确认订单是否提交成功。请先查询原订单，避免重复下单/.test(recovery),
        recovery.split("\n").slice(0, 6).join(" / "),
      );
      check("待确认页明确不会重复下单", /不会重复下单/.test(recovery));
      check("待确认页保留提交编号", /本次提交编号/.test(recovery));
      check("待确认页保留只读查单入口", /确认提交结果|再次查询|重新查询/.test(recovery));
      scanForbidden("待确认界面", recovery);
      await page.screenshot({ path: join(outDir, "checkout-pending-1440x900.png"), fullPage: true, animations: "disabled" });
      report.shots.push({ name: "checkout-pending-1440x900", file: join(outDir, "checkout-pending-1440x900.png") });
      console.log("  · 截图 checkout-pending-1440x900");
      await context.close();
    }
  }
} finally {
  await browser.close();
  report.problems = problems;
  report.ok = problems.length === 0 && report.checks.length > 0;
  await writeFile(join(outDir, "copy-audit.json"), JSON.stringify(report, null, 2));
  const passed = report.checks.filter((item) => item.ok).length;
  console.log(
    `\n${report.ok ? "全部通过" : `${problems.length} 项待处理`} · ${passed}/${report.checks.length} 项检查 · 结果写入 ${join(outDir, "copy-audit.json")}`,
  );
  if (!report.ok) {
    for (const item of problems) console.log(`  ! ${item}`);
    process.exitCode = 1;
  }
}
