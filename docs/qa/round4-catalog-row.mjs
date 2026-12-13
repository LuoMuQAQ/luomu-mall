#!/usr/bin/env node
/**
 * 落木第四轮 · 目录混排价格基线测量（响应拦截构造）。
 *
 * 真实目录里所有商品标题都是一行、都有副标题，看不出同排价格错位；
 * 这里在浏览器层把第一排改成「两行标题 / 无副标题 / 售罄 / 长价格 / 无评分」的混合组合，
 * 再量同一排所有价格中心坐标的差值，以及每张卡内加号与价格的垂直对齐。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"
 *   node docs/qa/round4-catalog-row.mjs --out=docs/qa/artifacts/round4/before-row
 *
 * 数据是拦截注入的合成数据，报告里会写明 fixture 来源，截图不能当作真实商品证据。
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
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round4/row"));
await mkdir(outDir, { recursive: true });
const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");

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
const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });

/** 第一排要构造的五种混排情况，后四项复用真实商品数据。 */
const MIX = [
  { title: "加长名称用于检验两行商品标题与同排价格加号的对齐", subtitle: null, rating: true },
  { title: "无副标题商品", subtitle: null, rating: false },
  { title: "行迹帆布挎包", subtitle: "可调肩带，内有随身物品隔层。", rating: true, soldOut: true },
  { title: "折线笔记本支架", subtitle: "折叠收纳，可调整屏幕高度。", rating: true, priceCents: 129900 },
  { title: "长价格与长标题同时出现时的对照商品名称", subtitle: "副标题在这里", rating: false, priceCents: 1899900 },
];

function mixItems(items) {
  return items.map((item, index) => {
    const patch = MIX[index];
    if (!patch) return item;
    return {
      ...item,
      title: patch.title,
      subtitle: patch.subtitle,
      avgRating: patch.rating ? 4 : 0,
      reviewCount: patch.rating ? 1 : 0,
      salesCount: patch.rating ? 5 : 0,
      minPriceCents: patch.priceCents ?? item.minPriceCents,
      maxPriceCents: patch.priceCents ?? item.maxPriceCents,
      totalStock: patch.soldOut ? 0 : item.totalStock,
      inStockSkuCount: patch.soldOut ? 0 : item.inStockSkuCount,
      quickBuySku: patch.soldOut ? null : item.quickBuySku,
    };
  });
}

const report = { web: WEB, generatedAt: new Date().toISOString(), synthetic: true, sizes: {} };

for (const [width, height] of [[1440, 900], [390, 844], [320, 680]]) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();

  await page.route("**/api/catalog/products?**", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      body: JSON.stringify({ ...body, items: mixItems(body.items ?? []) }),
      headers: { ...response.headers(), "content-type": "application/json; charset=utf-8" },
    });
  });

  await page.goto("/products", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);

  const data = await page.evaluate(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const cards = [...document.querySelectorAll(".lm-grid > .lm-card")];
    const rows = cards.map((card) => {
      const price = card.querySelector(".lm-card-foot .lm-price");
      const add = card.querySelector(".lm-card-add");
      const title = card.querySelector(".lm-card-body h3");
      const sub = card.querySelector(".lm-card-sub");
      const priceBox = price?.getBoundingClientRect();
      const addBox = add?.getBoundingClientRect();
      return {
        top: round(card.getBoundingClientRect().top + window.scrollY),
        title: title?.textContent?.trim() ?? "",
        titleLines: title ? Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)) : 0,
        titleHeight: title ? round(title.getBoundingClientRect().height) : null,
        hasSub: Boolean(sub),
        priceText: price?.textContent?.trim() ?? null,
        priceCenterY: priceBox ? round(priceBox.top + priceBox.height / 2 + window.scrollY) : null,
        priceBoxHeight: priceBox ? round(priceBox.height) : null,
        addCenterY: addBox ? round(addBox.top + addBox.height / 2 + window.scrollY) : null,
        addVsPrice: priceBox && addBox ? round((addBox.top + addBox.height / 2) - (priceBox.top + priceBox.height / 2)) : null,
      };
    });
    const bands = [];
    for (const row of rows) {
      const band = bands.find((item) => Math.abs(item.top - row.top) < 1.5);
      if (band) band.items.push(row);
      else bands.push({ top: row.top, items: [row] });
    }
    const bandsReport = bands.map((band) => {
      const prices = band.items.map((item) => item.priceCenterY).filter((value) => value !== null);
      const adds = band.items.map((item) => item.addVsPrice).filter((value) => value !== null);
      return {
        top: band.top,
        count: band.items.length,
        items: band.items,
        priceSpread: prices.length > 1 ? round(Math.max(...prices) - Math.min(...prices)) : 0,
        addVsPriceSpread: adds.length > 1 ? round(Math.max(...adds) - Math.min(...adds)) : 0,
      };
    });
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      docHeight: Math.round(document.documentElement.scrollHeight),
      bands: bandsReport,
      maxPriceSpread: bandsReport.length ? round(Math.max(...bandsReport.map((band) => band.priceSpread))) : 0,
      maxAddSpread: bandsReport.length ? round(Math.max(...bandsReport.map((band) => band.addVsPriceSpread))) : 0,
    };
  });

  const file = join(outDir, `catalog-mixed-${width}x${height}.png`);
  await page.screenshot({ path: file, animations: "disabled" });
  report.sizes[`${width}x${height}`] = { ...data, shot: file.replace(repo, ".").replace(/\\/g, "/") };
  console.log(
    `${width}x${height}: 同排价格中心最大差 ${data.maxPriceSpread}px，加号与价格垂直差 ${data.maxAddSpread}px`,
  );
  for (const band of data.bands) {
    console.log(
      `   排 y=${band.top} 价格中心 ${band.items.map((item) => item.priceCenterY).join(" / ")}，标题高 ${band.items
        .map((item) => item.titleHeight)
        .join(" / ")}`,
    );
  }
  await context.close();
}

await browser.close();
await writeFile(join(outDir, "row-report.json"), JSON.stringify(report, null, 2));
console.log(`报告 → ${join(outDir, "row-report.json")}`);
