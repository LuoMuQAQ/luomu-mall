#!/usr/bin/env node
/**
 * 落木第五轮 · 图库、单图/拼图渲染、回退与大图查看器综合验证（只读或路由拦截）。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"
 *   node docs/qa/round4-evidence.mjs --out=docs/qa/artifacts/round5/evidence
 */
import { execSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round4/evidence"));
await mkdir(outDir, { recursive: true });
const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const BUYER = {
  email: process.env.QA_BUYER_EMAIL ?? "buyer@luomu.demo",
  password: process.env.QA_BUYER_PASSWORD ?? "LuoMu@Buyer2026",
};
const ADMIN = {
  email: process.env.QA_ADMIN_EMAIL ?? "admin@luomu.demo",
  password: process.env.QA_ADMIN_PASSWORD ?? "LuoMu@Admin2026",
};

const requireFromRepo = createRequire(join(repo, "package.json"));
const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
const { chromium } = requireFromRepo(join(globalRoot, "@playwright", "cli", "node_modules", "playwright"));

const MOCK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><rect width="800" height="800" fill="#d8cebe"/><circle cx="400" cy="400" r="180" fill="#8b7355"/></svg>`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const shots = [];
const checks = [];
const failures = [];
const details = {};

function check(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) failures.push(`${name}${detail ? `：${detail}` : ""}`);
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function shot(page, name, clip) {
  const file = join(outDir, `${name}.png`);
  await page.screenshot({ path: file, clip, animations: "disabled" });
  shots.push(name);
  console.log(`  · 截图 ${name}`);
}

async function apiLogin(page, creds, endpoint = "/api/auth/login") {
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const status = await page.evaluate(async ({ payload, endpoint }) => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return res.status;
    }, { payload: creds, endpoint });
    if (status === 200) return 200;
    await page.waitForTimeout(status === 429 ? 10_000 : 2000 * attempt);
  }
  return 429;
}

async function resolveTargetIds(page) {
  await page.goto("/", { waitUntil: "networkidle" });
  return page.evaluate(async () => {
    const res = await fetch("/api/catalog/products?limit=50");
    const data = await res.json();
    const items = data.items ?? [];
    const byCode = (code, fallback) => items.find((item) => item.spuCode === code)?.id ?? fallback;
    return {
      lampId: byCode("LM-SPU-06", 6),
      trayId: byCode("LM-SPU-07", 7),
      cupId: byCode("LM-SPU-11", 11),
    };
  });
}

async function measureStudioPhotos(page, routeName) {
  return page.evaluate((name) => {
    const round = (v) => Math.round(v * 100) / 100;
    const photos = [...document.querySelectorAll(".studio-photo")].map((node) => {
      const box = node.getBoundingClientRect();
      const img = node.querySelector("img");
      const imgBox = img?.getBoundingClientRect();
      const ratio = imgBox && box.width > 0 ? round(imgBox.width / box.width) : null;
      return {
        kind: node.getAttribute("data-photo-kind") ?? null,
        src: img?.getAttribute("src") ?? null,
        boxW: round(box.width),
        imgW: imgBox ? round(imgBox.width) : null,
        ratio,
        naturalWidth: img?.naturalWidth ?? 0,
      };
    });
    const bad = photos.filter((item) => {
      if (item.naturalWidth === 0 && item.kind !== "cover") return true;
      if (item.kind === "single" && (item.ratio === null || item.ratio < 0.94 || item.ratio > 1.06)) return true;
      if (item.kind === "sheet" && (item.ratio === null || item.ratio < 1.94 || item.ratio > 2.06)) return true;
      return false;
    });
    return { routeName: name, total: photos.length, singles: photos.filter((p) => p.kind === "single").length, sheets: photos.filter((p) => p.kind === "sheet").length, covers: photos.filter((p) => p.kind === "cover").length, bad };
  }, routeName);
}

try {
  // ── 一、保留第四轮基线对照截图 + gallery-state.json ───────────────
  let ids = { lampId: 6, trayId: 7, cupId: 11 };
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB });
    ids = await resolveTargetIds(page);
    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    const fold = { x: 0, y: 60, width: 1440, height: 760 };
    await shot(page, "lamp-grey-generic", fold);
    await page.locator('.dtl-spec:has-text("米白")').click();
    await page.waitForTimeout(400);
    await shot(page, "lamp-ivory-ai", fold);
    const notes = await page.evaluate(() => ({
      note: document.querySelector(".dtl-photo-note")?.textContent?.trim().replace(/\s+/g, " "),
      selected: document.querySelector(".dtl-spec-selected")?.textContent?.trim(),
      subtotal: document.querySelector(".dtl-subtotal")?.textContent?.trim(),
      buybar: document.querySelector(".dtl-buybar-price")?.textContent?.trim().replace(/\s+/g, " "),
      alt: document.querySelector(".dtl-stage img")?.getAttribute("alt"),
    }));
    await page.locator(".dtl-thumbs button").nth(1).click();
    await page.waitForTimeout(400);
    await shot(page, "lamp-scene-thumb", fold);
    await page.locator(".dtl-zoom").first().click();
    await page.waitForTimeout(500);
    await shot(page, "lamp-viewer");
    const viewer = await page.evaluate(() => ({
      title: document.querySelector(".lm-modal h2")?.textContent?.trim(),
      thumbs: document.querySelectorAll(".lm-photo-viewer-strip button").length,
      hasBack: /回到购买区/.test(document.querySelector(".lm-photo-viewer")?.textContent ?? ""),
    }));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const afterClose = await page.evaluate(() => ({
      dialogs: document.querySelectorAll("dialog[open]").length,
      subtotal: document.querySelector(".dtl-subtotal")?.textContent?.trim(),
      selected: document.querySelector(".dtl-spec[aria-pressed='true'] .dtl-spec-name")?.textContent?.trim(),
    }));
    await writeFile(join(outDir, "gallery-state.json"), JSON.stringify({ notes, viewer, afterClose }, null, 2));
    await page.close();
  }

  // 白釉杯：手机看局部图
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "zh-CN", baseURL: WEB });
    await page.goto(`/products/${ids.cupId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    await page.locator("#product-closeup-title").scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await shot(page, "cup-closeup-390");
    await page.close();
  }

  // ── 二、全站表面单图 vs 拼图渲染比例与零详情串请求 ────────────────
  console.log("\n二、全站各页面单图 / 拼图比例检查");
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      baseURL: WEB,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    let detailRequestsOnList = 0;
    page.on("request", (req) => {
      if (/\/api\/catalog\/products\/\d+$/.test(req.url())) detailRequestsOnList += 1;
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const homeSurface = await measureStudioPhotos(page, "home");

    // 首页 QuickShop 弹窗也测一次单图比例
    let quickShopSurface = null;
    const lampAdd = page.locator(".lm-card:has-text('晨光调光台灯') .lm-card-add").first();
    if (await lampAdd.count()) {
      await lampAdd.click();
      await page.locator(".quick-modal").waitFor({ timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(300);
      quickShopSurface = await measureStudioPhotos(page, "quickshop");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }

    await page.goto("/products", { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const catalogSurface = await measureStudioPhotos(page, "catalog");
    check("目录与列表页不发详情接口请求", detailRequestsOnList === 0, `requests=${detailRequestsOnList}`);

    const buyerStatus = await apiLogin(page, BUYER);
    const customerSurfaces = [];
    if (buyerStatus === 200) {
      for (const [label, path] of [["favorites", "/favorites"], ["cart", "/cart"], ["checkout", "/checkout"], ["orders", "/orders"]]) {
        await page.goto(path, { waitUntil: "networkidle" });
        await page.waitForTimeout(500);
        customerSurfaces.push(await measureStudioPhotos(page, label));
      }
    }

    const adminContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      baseURL: WEB,
      reducedMotion: "reduce",
    });
    const adminPage = await adminContext.newPage();
    await adminPage.goto("/admin", { waitUntil: "networkidle" });
    const adminStatus = await apiLogin(adminPage, ADMIN, "/api/admin/auth/login");
    let adminSurface = null;
    if (adminStatus === 200) {
      await adminPage.goto("/admin/products", { waitUntil: "networkidle" });
      await adminPage.waitForTimeout(600);
      adminSurface = await measureStudioPhotos(adminPage, "admin-products");
    }
    await adminContext.close();

    const allSurfaces = [homeSurface, quickShopSurface, catalogSurface, ...customerSurfaces, adminSurface].filter(Boolean);
    const allBad = allSurfaces.flatMap((item) => item.bad.map((b) => ({ route: item.routeName, ...b })));
    details.surfaces = allSurfaces;
    check(
      "全站各页面单图(100%)与拼图(200%)比例准确且无损坏图",
      allBad.length === 0 && homeSurface.singles >= 2 && catalogSurface.singles >= 2 && catalogSurface.sheets >= 2,
      `checked=${allSurfaces.map((s) => `${s.routeName}:${s.total}`).join(", ")}, bad=${JSON.stringify(allBad)}`,
    );
    await context.close();
  }

  // ── 三、单图失败回退拼图（同层不循环）与双失败回退封面 ─────────────
  console.log("\n三、主图失败回退与无循环请求");
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    let heroHits = 0;
    await page.route("**/*lm-spu-06-{hero,gray,black}*", async (route) => {
      if (route.request().url().includes("import") || route.request().resourceType() !== "image") {
        await route.continue();
        return;
      }
      heroHits += 1;
      await route.fulfill({ status: 404, body: "missing" });
    });
    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const fallbackState = await page.evaluate(() => {
      const photo = document.querySelector(".dtl-stage .studio-photo");
      const img = photo?.querySelector("img");
      const box = photo?.getBoundingClientRect();
      const imgBox = img?.getBoundingClientRect();
      return {
        kind: photo?.getAttribute("data-photo-kind"),
        className: photo?.className,
        src: img?.getAttribute("src"),
        alt: img?.getAttribute("alt"),
        ratio: box && imgBox && box.width > 0 ? Math.round((imgBox.width / box.width) * 100) / 100 : null,
        badge: document.querySelector(".dtl-photo-badge")?.textContent?.trim(),
        note: document.querySelector(".dtl-photo-note")?.textContent?.trim(),
      };
    });
    details.heroFallbackSheet = { heroHits, ...fallbackState };
    check(
      "专属主图失败仅请求 1 次并同步切到 200% 拼图与说明",
      heroHits === 1 && fallbackState.kind === "sheet" && Math.abs((fallbackState.ratio ?? 0) - 2) < 0.08 && fallbackState.badge === "商品示意图" && Boolean(fallbackState.alt),
      JSON.stringify(details.heroFallbackSheet),
    );
    await shot(page, "lamp-hero-fallback-sheet", { x: 0, y: 60, width: 1440, height: 760 });
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.route("**/*lm-spu-06-{hero,gray,black}*", (route) => {
      if (route.request().url().includes("import") || route.request().resourceType() !== "image") {
        return route.continue();
      }
      return route.fulfill({ status: 404, body: "missing" });
    });
    await page.route("**/*daily*", (route) => {
      if (route.request().url().includes("import") || route.request().resourceType() !== "image") {
        return route.continue();
      }
      return route.fulfill({ status: 404, body: "missing" });
    });
    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const coverState = await page.evaluate(() => ({
      hasStudioPhoto: Boolean(document.querySelector(".dtl-stage .studio-photo")),
      src: document.querySelector(".dtl-stage img")?.getAttribute("src"),
      alt: document.querySelector(".dtl-stage img")?.getAttribute("alt"),
      notes: document.querySelectorAll(".dtl-photo-note").length,
      naturalWidth: document.querySelector(".dtl-stage img")?.naturalWidth ?? 0,
    }));
    details.heroAndSheetFallbackCover = coverState;
    check(
      "主图与拼图双失败回退 spu 占位封面且不留示意图说明",
      !coverState.hasStudioPhoto && /spu-06\.svg/.test(coverState.src ?? "") && coverState.notes === 0 && Boolean(coverState.alt) && coverState.naturalWidth > 0,
      JSON.stringify(coverState),
    );
    await ctx.close();
  }

  // ── 四、商家上传图集优先级矩阵 ───────────────────────────────────
  console.log("\n四、商家图集优先级与上传失败处理");
  async function runMerchantCase(caseName, patchProduct, routeMap = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.route(`**/api/catalog/products/${ids.lampId}`, async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({
        response,
        body: JSON.stringify({ ...data, ...patchProduct }),
        headers: { ...response.headers(), "content-type": "application/json; charset=utf-8" },
      });
    });
    for (const [pattern, mode] of Object.entries(routeMap)) {
      await page.route(pattern, (route) =>
        mode === 404
          ? route.fulfill({ status: 404, body: "missing" })
          : route.fulfill({ status: 200, contentType: "image/svg+xml", body: MOCK_SVG }),
      );
    }
    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(450);
    const state = await page.evaluate(() => ({
      stageSrc: document.querySelector(".dtl-stage img")?.getAttribute("src") ?? null,
      fallbackCount: document.querySelectorAll(".dtl-stage .lm-img-fallback").length,
      thumbSrcs: [...document.querySelectorAll(".dtl-thumbs img")].map((img) => img.getAttribute("src")),
      zoomCount: document.querySelectorAll(".dtl-zoom").length,
      noteCount: document.querySelectorAll(".dtl-photo-note").length,
      aiSectionCount: document.querySelectorAll("#product-closeup-title, #product-scene-title").length,
    }));
    if (caseName === "defaultCoverWithUploads") {
      await shot(page, "merchant-default-cover", { x: 0, y: 60, width: 1440, height: 760 });
    }
    let viewerBarCount = null;
    if (caseName === "emptyCoverSingleUpload" && state.zoomCount > 0) {
      await page.locator(".dtl-zoom").first().click();
      await page.waitForTimeout(300);
      viewerBarCount = await page.locator(".lm-photo-viewer-bar").count();
      await shot(page, "single-upload-viewer");
      await page.keyboard.press("Escape");
    }
    await ctx.close();
    return { ...state, viewerBarCount };
  }

  const m1 = await runMerchantCase(
    "defaultCoverWithUploads",
    { coverUrl: "/images/products/spu-06.svg", gallery: ["/uploads/mock-m1.webp", "/uploads/mock-m2.webp"] },
    { "**/uploads/mock-m*.webp": 200 },
  );
  const m2 = await runMerchantCase(
    "realCoverDedupedWithUploads",
    { coverUrl: "/uploads/mock-cover.webp", gallery: ["/uploads/mock-cover.webp", "/uploads/mock-m2.webp"] },
    { "**/uploads/mock-*.webp": 200 },
  );
  const m3 = await runMerchantCase(
    "emptyCoverSingleUpload",
    { coverUrl: "", gallery: ["/uploads/mock-m1.webp"] },
    { "**/uploads/mock-m1.webp": 200 },
  );
  const m4 = await runMerchantCase(
    "brokenFirstUploadSkipsNext",
    { coverUrl: "/images/products/spu-06.svg", gallery: ["/uploads/mock-broken.webp", "/uploads/mock-m2.webp"] },
    { "**/uploads/mock-broken.webp": 404, "**/uploads/mock-m2.webp": 200 },
  );
  const m5 = await runMerchantCase(
    "allUploadsBroken",
    { coverUrl: "/uploads/mock-broken-cover.webp", gallery: ["/uploads/mock-broken-1.webp"] },
    { "**/uploads/mock-broken*.webp": 404 },
  );
  details.merchantGallery = { m1, m2, m3, m4, m5 };
  check(
    "默认封面 + 商家图集不混入占位图与 AI 演示图",
    m1.stageSrc === "/uploads/mock-m1.webp" && m1.thumbSrcs.length === 2 && m1.zoomCount === 1 && m1.noteCount === 0 && m1.aiSectionCount === 0,
    JSON.stringify(m1),
  );
  check(
    "真实封面 + 图集自动去重且保留放大",
    m2.stageSrc === "/uploads/mock-cover.webp" && m2.thumbSrcs.length === 2 && m2.zoomCount === 1,
    JSON.stringify(m2),
  );
  check(
    "空封面 + 单张商家上传可浏览且隐藏大图分页条",
    m3.stageSrc === "/uploads/mock-m1.webp" && m3.thumbSrcs.length === 0 && m3.zoomCount === 1 && m3.viewerBarCount === 0,
    JSON.stringify(m3),
  );
  check(
    "首张上传图加载失败自动切到下一张有效图并隐藏坏图缩略图",
    m4.stageSrc === "/uploads/mock-m2.webp" && m4.thumbSrcs.length === 0 && m4.zoomCount === 1,
    JSON.stringify(m4),
  );
  check(
    "全部商家图加载失败安静回退图标占位且隐藏放大按钮",
    m5.fallbackCount === 1 && m5.zoomCount === 0,
    JSON.stringify(m5),
  );

  // ── 五、PhotoViewer 键盘/焦点/滚动恢复/「回到购买区」与去重说明 ──
  console.log("\n五、PhotoViewer 键盘方向键、焦点与滚动恢复及轻量化回到购买区");
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);

    const backBuyMetrics = await page.evaluate(() => {
      const links = [...document.querySelectorAll(".dtl-back-buy")];
      const buy = document.querySelector("#product-buy");
      const first = links[0];
      const style = first ? getComputedStyle(first) : null;
      return {
        count: links.length,
        insideBuyPanel: Boolean(first && buy && buy.contains(first)),
        bg: style?.backgroundColor ?? null,
        borderTopWidth: style?.borderTopWidth ?? null,
      };
    });
    check(
      "页面深处仅保留一处轻量无边框 .dtl-back-buy",
      backBuyMetrics.count === 1 && !backBuyMetrics.insideBuyPanel && backBuyMetrics.bg === "rgba(0, 0, 0, 0)" && backBuyMetrics.borderTopWidth === "0px",
      JSON.stringify(backBuyMetrics),
    );

    await page.locator('.dtl-spec:has-text("米白")').click();
    await page.waitForTimeout(250);
    const noteDedupe = await page.evaluate(() => {
      const badge = document.querySelector(".dtl-photo-badge")?.textContent?.trim() ?? "";
      const body = [...document.querySelectorAll(".dtl-photo-note span")].slice(1).map((n) => n.textContent?.trim() ?? "").join(" ");
      return { badge, body, repeated: badge ? body.includes(badge) : false };
    });
    check(
      "图片说明角标与正文不重复",
      noteDedupe.badge === "AI 配色示意" && !noteDedupe.repeated,
      JSON.stringify(noteDedupe),
    );

    // 滚动后打开大图 -> 关闭恢复焦点与 scrollY
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.waitForTimeout(200);
    const scrollBefore = await page.evaluate(() => Math.round(window.scrollY));
    await page.locator(".dtl-zoom").first().click();
    await page.waitForTimeout(250);
    const viewerInit = await page.evaluate(() => ({
      title: document.querySelector(".lm-modal-head h2")?.textContent?.trim(),
      activeTag: document.activeElement?.tagName,
      inHeadClose: Boolean(document.activeElement?.closest(".lm-modal-head")),
      hasNoteInViewer: Boolean(document.querySelector(".lm-photo-viewer .dtl-photo-note")),
    }));
    // 从关闭按钮焦点直接按一次 ArrowRight
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(180);
    const afterRight = await page.evaluate(() => document.querySelector(".lm-modal-head h2")?.textContent?.trim());
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(180);
    const afterLeft = await page.evaluate(() => document.querySelector(".lm-modal-head h2")?.textContent?.trim());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    const afterEscape = await page.evaluate(() => ({
      dialogs: document.querySelectorAll("dialog[open]").length,
      focusedZoom: Boolean(document.activeElement?.classList.contains("dtl-zoom")),
      scrollAfter: Math.round(window.scrollY),
    }));
    check(
      "PhotoViewer 从关闭按钮首按 ArrowRight 即切下一张且内置说明",
      viewerInit.inHeadClose && viewerInit.hasNoteInViewer && /图片 2\/3/.test(afterRight ?? "") && /图片 1\/3/.test(afterLeft ?? ""),
      JSON.stringify({ viewerInit, afterRight, afterLeft }),
    );
    check(
      "Escape 关闭大图后恢复触发按钮焦点与原滚动位置",
      afterEscape.dialogs === 0 && afterEscape.focusedZoom && Math.abs(afterEscape.scrollAfter - scrollBefore) <= 45,
      JSON.stringify({ scrollBefore, ...afterEscape }),
    );

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator(".dtl-zoom").first().click();
    await page.waitForTimeout(250);
    await page.locator('.lm-photo-viewer button:has-text("回到购买区")').click();
    await page.waitForTimeout(300);
    const afterBackToBuy = await page.evaluate(() => ({
      dialogs: document.querySelectorAll("dialog[open]").length,
      activeId: document.activeElement?.id ?? null,
      inBuy: Boolean(document.activeElement?.closest("#product-buy")),
      focusedZoom: Boolean(document.activeElement?.classList.contains("dtl-zoom")),
    }));
    details.viewerKeyboardFocus = { viewerInit, afterRight, afterLeft, afterEscape, afterBackToBuy };
    check(
      "大图查看器「回到购买区」不被恢复焦点抢回，真实聚焦购买区",
      afterBackToBuy.dialogs === 0 && afterBackToBuy.inBuy && !afterBackToBuy.focusedZoom,
      JSON.stringify(afterBackToBuy),
    );
    await ctx.close();
  }

  // ── 六、手机 390×844 横滑切换（防纵向滚动与微抖误触） ────────────────
  console.log("\n六、手机 390×844 横滑切图与防误触");
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "zh-CN",
      baseURL: WEB,
      reducedMotion: "reduce",
      hasTouch: true,
      isMobile: true,
    });
    const page = await ctx.newPage();
    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);

    async function swipe(selector, dx, dy, twoFingers = false) {
      await page.evaluate(([sel, deltaX, deltaY, multi]) => {
        const target = document.querySelector(sel);
        if (!target) throw new Error(`missing swipe target: ${sel}`);
        const rect = target.getBoundingClientRect();
        const x0 = Math.round(rect.left + rect.width / 2);
        const y0 = Math.round(rect.top + rect.height / 2);
        const mk = (id, x, y) => new Touch({ identifier: id, target, clientX: x, clientY: y, pageX: x, pageY: y });
        const tStart = multi ? [mk(1, x0, y0), mk(2, x0 + 20, y0)] : [mk(1, x0, y0)];
        target.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: tStart, targetTouches: tStart, changedTouches: tStart }));
        const tMove = multi ? [mk(1, x0 + deltaX, y0 + deltaY), mk(2, x0 + 20, y0)] : [mk(1, x0 + deltaX, y0 + deltaY)];
        target.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: tMove, targetTouches: tMove, changedTouches: tMove }));
        const tEnd = multi ? [] : [mk(1, x0 + deltaX, y0 + deltaY)];
        target.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: tEnd.length ? tEnd : [mk(1, x0 + deltaX, y0 + deltaY)] }));
      }, [selector, dx, dy, twoFingers]);
      await page.waitForTimeout(220);
    }

    const activeThumb = () => page.evaluate(() => [...document.querySelectorAll(".dtl-thumbs button")].findIndex((b) => b.getAttribute("aria-pressed") === "true"));
    const buySnapshot = () => page.evaluate(() => ({
      spec: document.querySelector(".dtl-spec[aria-pressed='true'] .dtl-spec-name")?.textContent?.trim(),
      qty: document.querySelector(".dtl-buy .lm-qty input")?.value,
      subtotal: document.querySelector(".dtl-subtotal")?.textContent?.trim(),
    }));

    const s0 = await buySnapshot();
    const idxBefore = await activeThumb();
    await swipe(".dtl-stage", -110, 8);
    const idxAfterHoriz = await activeThumb();
    const s1 = await buySnapshot();
    await swipe(".dtl-stage", 8, -120);
    const idxAfterVert = await activeThumb();
    await swipe(".dtl-stage", 12, 2);
    const idxAfterJitter = await activeThumb();
    await swipe(".dtl-stage", -100, 5, true);
    const idxAfterPinch = await activeThumb();

    await page.locator(".dtl-zoom").first().click();
    await page.waitForTimeout(250);
    const vBefore = await page.evaluate(() => document.querySelector(".lm-modal-head h2")?.textContent?.trim());
    await swipe(".lm-photo-viewer-stage", -110, 6);
    const vAfterHoriz = await page.evaluate(() => document.querySelector(".lm-modal-head h2")?.textContent?.trim());
    await swipe(".lm-photo-viewer-stage", 6, -120);
    const vAfterVert = await page.evaluate(() => document.querySelector(".lm-modal-head h2")?.textContent?.trim());
    await shot(page, "mobile-swipe-viewer");

    details.mobileSwipe = { idxBefore, idxAfterHoriz, idxAfterVert, idxAfterJitter, idxAfterPinch, s0, s1, vBefore, vAfterHoriz, vAfterVert };
    check(
      "390×844 主图舞台仅单指大角度横滑切图，不改已选规格/数量/金额，忽略纵滑/微抖/双指",
      idxBefore === 0 && idxAfterHoriz === 1 && idxAfterVert === 1 && idxAfterJitter === 1 && idxAfterPinch === 1 && JSON.stringify(s0) === JSON.stringify(s1),
      JSON.stringify(details.mobileSwipe),
    );
    check(
      "390×844 PhotoViewer 横滑切换且纵滑不误切",
      /3\/3/.test(vBefore ?? "") && /1\/3/.test(vAfterHoriz ?? "") && /1\/3/.test(vAfterVert ?? ""),
      `${vBefore} -> ${vAfterHoriz} -> ${vAfterVert}`,
    );
    await ctx.close();
  }

  // ── 七、快速切色、先发后至乱序与配色图失败回退（Vite catalog.json 受控夹具） ──
  console.log("\n七、快速切色先发后至与失败回退");
  {
    const rawCatalog = JSON.parse(await readFile(join(repo, "client/src/assets/products/catalog.json"), "utf8"));
    const patchedCatalog = {
      ...rawCatalog,
      products: rawCatalog.products.map((entry) =>
        entry.spuCode === "LM-SPU-06"
          ? {
              ...entry,
              frames: [
                {
                  id: "mock-lamp-grey",
                  role: "hero",
                  srcKey: "products/lm-spu-11-hero.webp",
                  origin: "photo",
                  colors: ["岩灰"],
                  depicts: "岩灰金属灯体",
                  colorVerified: true,
                  alt: "晨光调光台灯 · 岩灰实拍",
                },
                entry.frames[0],
                {
                  id: "mock-lamp-black",
                  role: "hero",
                  srcKey: "products/lm-spu-07-hero.webp",
                  origin: "photo",
                  colors: ["墨黑"],
                  depicts: "墨黑金属灯体",
                  colorVerified: true,
                  alt: "晨光调光台灯 · 墨黑实拍",
                },
                ...entry.frames.slice(1),
              ],
            }
          : entry,
      ),
    };

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    let catalogHooked = false;
    let failGrey = false;
    await page.route("**/src/assets/products/catalog.json*", async (route) => {
      catalogHooked = true;
      const response = await route.fetch();
      const ct = response.headers()["content-type"] || "";
      const body = ct.includes("javascript")
        ? `export default ${JSON.stringify(patchedCatalog)};`
        : JSON.stringify(patchedCatalog);
      await route.fulfill({ status: 200, contentType: ct || "application/javascript", body });
    });
    await page.route("**/*lm-spu-11-hero*", async (route) => {
      if (failGrey) {
        await route.fulfill({ status: 404, body: "missing" });
        return;
      }
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });

    await page.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(450);

    if (catalogHooked) {
      // 点击米白先离开岩灰，再快速：岩灰(慢 600ms) -> 墨黑(快)
      await page.locator('.dtl-spec:has-text("米白")').click();
      await page.waitForTimeout(100);
      await page.locator('.dtl-spec:has-text("岩灰")').click();
      await page.waitForTimeout(30);
      await page.locator('.dtl-spec:has-text("墨黑")').click();
      await page.waitForTimeout(850);
      const afterRace = await page.evaluate(() => ({
        selected: document.querySelector(".dtl-spec[aria-pressed='true'] .dtl-spec-name")?.textContent?.trim(),
        badge: document.querySelector(".dtl-photo-badge")?.textContent?.trim(),
        src: document.querySelector(".dtl-stage img")?.getAttribute("src"),
        alt: document.querySelector(".dtl-stage img")?.getAttribute("alt"),
      }));

    const ctxFail = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
    const pageFail = await ctxFail.newPage();
    await pageFail.route("**/src/assets/products/catalog.json*", async (route) => {
      const response = await route.fetch();
      const ct = response.headers()["content-type"] || "";
      const body = ct.includes("javascript")
        ? `export default ${JSON.stringify(patchedCatalog)};`
        : JSON.stringify(patchedCatalog);
      await route.fulfill({ status: 200, contentType: ct || "application/javascript", body });
    });
    await pageFail.route("**/*lm-spu-11-hero*", (route) => {
      if (route.request().url().includes("import") || route.request().resourceType() !== "image") {
        return route.continue();
      }
      return route.fulfill({ status: 404, body: "missing" });
    });
    await pageFail.goto(`/products/${ids.lampId}`, { waitUntil: "networkidle" });
    await pageFail.waitForTimeout(450);
    const afterGreyFail = await pageFail.evaluate(() => ({
      selected: document.querySelector(".dtl-spec[aria-pressed='true'] .dtl-spec-name")?.textContent?.trim(),
      hasFallbackOrSheet: Boolean(
        document.querySelector(".dtl-stage .lm-img-fallback") ||
          document.querySelector(".dtl-stage .studio-photo[data-photo-kind='sheet']"),
      ),
      badge: document.querySelector(".dtl-photo-badge")?.textContent?.trim(),
      brokenImgCount: [...document.querySelectorAll(".dtl-stage img")].filter((i) => i.naturalWidth === 0).length,
    }));
    await pageFail.locator('.dtl-spec:has-text("米白")').click();
    await pageFail.waitForTimeout(350);
    const afterRecover = await pageFail.evaluate(() => ({
      selected: document.querySelector(".dtl-spec[aria-pressed='true'] .dtl-spec-name")?.textContent?.trim(),
      badge: document.querySelector(".dtl-photo-badge")?.textContent?.trim(),
      naturalWidth: document.querySelector(".dtl-stage img")?.naturalWidth ?? 0,
    }));
    await ctxFail.close();
    details.colorRaceAndFallback = { afterRace, afterGreyFail, afterRecover };
    check(
      "快速切色（岩灰慢 -> 墨黑快）不闪烁回旧图且保持墨黑实拍",
      afterRace.selected === "墨黑" && afterRace.badge === "商品实拍" && /lm-spu-07-hero|data:image/.test(afterRace.src ?? "") && /墨黑实拍/.test(afterRace.alt ?? ""),
      JSON.stringify(afterRace),
    );
    check(
      "已核实配色图加载失败平稳回退且切回有效色即刻恢复",
      afterGreyFail.hasFallbackOrSheet && afterGreyFail.brokenImgCount === 0 && afterGreyFail.badge === "商品示意图" && afterRecover.selected === "米白" && afterRecover.naturalWidth > 0,
      JSON.stringify({ afterGreyFail, afterRecover }),
    );
    } else {
      details.colorRaceAndFallback = { skipped: "catalog.json 已被静态内联（非 Vite dev），请在开发端口运行" };
      check("快速切色受控夹具仅在开发服务下注入", false, "catalog.json route 未命中");
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  const report = {
    web: WEB,
    generatedAt: new Date().toISOString(),
    ok: failures.length === 0 && checks.length > 0,
    passed: checks.filter((c) => c.ok).length,
    total: checks.length,
    failures,
    shots,
    checks,
    details,
  };
  await writeFile(join(outDir, "evidence-report.json"), JSON.stringify(report, null, 2));
  console.log(`\n截图 ${shots.length} 张 · 检查 ${report.passed}/${report.total} 通过 → ${outDir}`);
  if (!report.ok) {
    for (const msg of failures) console.log(`  ! ${msg}`);
    process.exitCode = 1;
  }
}
