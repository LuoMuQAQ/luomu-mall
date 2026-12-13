#!/usr/bin/env node
/**
 * 落木第四轮 · 同环境改前改后截图与测量。
 *
 * 只读页面（除登录接口），不写入商品、库存或订单：
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"
 *   node docs/qa/round4-shots.mjs --out=docs/qa/artifacts/round4/before
 *
 * 参数：
 *   --out=<目录>     输出目录，默认 docs/qa/artifacts/round4/shots
 *   --only=home,catalog,detail,lamp,cup,tray   只跑其中几段
 *   --tag=<标识>     同一轮使用的验收标识，写入 measurements.json
 *
 * 与 round2-shots.mjs 的差别：商品 ID 一律按 SPU 编码从接口读取，不写死；
 * 详情部分额外采集图库状态、图片说明、规格按钮与固定栏金额，供第四轮比对。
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
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round4/shots"));
const tag = arg("tag", "round4");
await mkdir(outDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const only = new Set(
  (arg("only", "") ?? "").split(",").map((value) => value.trim()).filter(Boolean),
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

function gitInfo() {
  try {
    const commit = execSync("git rev-parse HEAD", { cwd: repo, encoding: "utf8" }).trim();
    const dirty = execSync("git status --porcelain", { cwd: repo, encoding: "utf8" }).trim().length > 0;
    return { commit, dirty };
  } catch {
    return { commit: null, dirty: null };
  }
}

const TARGETS = {
  lamp: "LM-SPU-06",
  cup: "LM-SPU-11",
  tray: "LM-SPU-07",
};
const SIZES = [
  [1440, 900],
  [768, 1024],
  [390, 844],
];

const playwright = loadPlaywright();
const chromePath = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true });
const shots = [];
const measurements = {};
const startedAt = new Date().toISOString();

async function makeContext(width, height, extra = {}) {
  return browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
    ...extra,
  });
}

async function settle(page) {
  await page.evaluate(async () => {
    const stepSize = Math.round(window.innerHeight * 0.8);
    for (let y = 0; y < document.body.scrollHeight; y += stepSize) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 55));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 110));
  });
  await page.waitForTimeout(160);
}

async function shot(page, name, { full = false } = {}) {
  await settle(page);
  const file = join(outDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: full, animations: "disabled" });
  shots.push({ name, file: file.replace(repo, ".").replace(/\\/g, "/") });
  console.log(`  ✓ ${name}`);
}

/** 按 SPU 编码读商品 ID，避免把演示库的自增 ID 写进测试。 */
async function productIds() {
  const request = await browser.newPage();
  await request.goto(`${WEB}/products`, { waitUntil: "networkidle" });
  const items = await request.evaluate(async () => {
    const res = await fetch("/api/catalog/products?pageSize=100");
    const page = await res.json();
    return page.items.map((item) => ({ id: item.id, spuCode: item.spuCode, title: item.title }));
  });
  await request.close();
  const bySpu = new Map(items.map((item) => [item.spuCode, item]));
  const result = {};
  for (const [label, spuCode] of Object.entries(TARGETS)) {
    const hit = bySpu.get(spuCode);
    result[label] = hit ? { ...hit } : null;
  }
  measurements.spu = result;
  return result;
}

async function measureCatalog(page, label) {
  const data = await page.evaluate(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const cards = [...document.querySelectorAll(".lm-grid > .lm-card, .lm-grid > article")];
    const rows = [];
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      const price = card.querySelector(".lm-card-foot .lm-price, .lm-price");
      const add = card.querySelector(".lm-card-add");
      const title = card.querySelector(".lm-card-body h3");
      const photo = card.querySelector(".studio-photo");
      const img = photo?.querySelector("img");
      const photoBox = photo?.getBoundingClientRect();
      const imgBox = img?.getBoundingClientRect();
      const priceBox = price?.getBoundingClientRect();
      const addBox = add?.getBoundingClientRect();
      rows.push({
        top: round(box.top + window.scrollY),
        text: title?.textContent?.trim() ?? "",
        titleHeight: title ? round(title.getBoundingClientRect().height) : null,
        photoKind: photo?.getAttribute("data-photo-kind") ?? null,
        imgRatio: photoBox && imgBox && photoBox.width > 0 ? round(imgBox.width / photoBox.width) : null,
        priceCenterY: priceBox ? round(priceBox.top + priceBox.height / 2 + window.scrollY) : null,
        addCenterY: addBox ? round(addBox.top + addBox.height / 2 + window.scrollY) : null,
        addVsPrice: priceBox && addBox
          ? round((addBox.top + addBox.height / 2) - (priceBox.top + priceBox.height / 2))
          : null,
        soldOut: Boolean(card.querySelector(".lm-card-stock")),
        hasSub: Boolean(card.querySelector(".lm-card-sub")),
        hasStats: Boolean(card.querySelector(".lm-card-stats")),
      });
    }
    // 按视觉行分组：以卡片顶部为基准，同一排的卡片顶差应小于 1px。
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
        priceCenterYs: prices,
        priceSpread: prices.length > 1 ? round(Math.max(...prices) - Math.min(...prices)) : 0,
        addVsPriceSpread: adds.length > 1 ? round(Math.max(...adds) - Math.min(...adds)) : 0,
        titleHeights: band.items.map((item) => item.titleHeight),
      };
    });
    const spread = bandsReport.map((band) => band.priceSpread);
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      firstTileTop: (() => {
        const tile = document.querySelector(".lm-grid .lm-card-stage");
        return tile ? round(tile.getBoundingClientRect().top + window.scrollY) : null;
      })(),
      cardCount: cards.length,
      photos: rows.map((row) => ({ text: row.text, photoKind: row.photoKind, imgRatio: row.imgRatio })),
      bands: bandsReport,
      maxPriceSpread: spread.length ? round(Math.max(...spread)) : 0,
      docHeight: Math.round(document.documentElement.scrollHeight),
    };
  });
  measurements[label] = data;
  console.log(
    `  · ${label}: 每排价格中心最大差 ${data.maxPriceSpread}px，第一排图 y=${data.firstTileTop}，文档高 ${data.docHeight}`,
  );
  return data;
}

async function measureDetail(page, label) {
  const data = await page.evaluate(() => {
    const top = (selector) => {
      const node = document.querySelector(selector);
      return node ? Math.round(node.getBoundingClientRect().top + window.scrollY) : null;
    };
    const text = (selector) => document.querySelector(selector)?.textContent?.trim().replace(/\s+/g, " ") ?? null;
    const stage = document.querySelector(".dtl-stage");
    const thumbs = [...document.querySelectorAll(".dtl-thumbs button")];
    const hero = document.querySelector(".dtl-stage img, .dtl-stage .lm-img-fallback");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      h1: text("h1"),
      photoNote: text(".dtl-photo-note"),
      heroSrc: hero?.getAttribute("src") ?? null,
      heroAlt: hero?.getAttribute("alt") ?? null,
      heroRatio: stage ? Math.round((stage.getBoundingClientRect().width / stage.getBoundingClientRect().height) * 100) / 100 : null,
      thumbCount: thumbs.length,
      thumbLabels: thumbs.map((node) => node.getAttribute("aria-label")),
      specCount: document.querySelectorAll(".dtl-spec-list .dtl-spec").length,
      firstSpecPressed: document.querySelector(".dtl-spec[aria-pressed='true'] .dtl-spec-name")?.textContent?.trim() ?? null,
      legend: text(".dtl-spec-selected"),
      subtotal: text(".dtl-subtotal"),
      buybarPrice: text(".dtl-buybar-price strong"),
      sections: [...document.querySelectorAll(".dtl-section h2")].map((node) => ({
        text: node.textContent.trim(),
        top: Math.round(node.getBoundingClientRect().top + window.scrollY),
      })),
      stageTop: top(".dtl-stage"),
      ctaTop: top(".dtl-cta"),
      docHeight: Math.round(document.documentElement.scrollHeight),
    };
  });
  measurements[label] = data;
  console.log(
    `  · ${label}: 图库 ${data.thumbCount} 张，分区 ${data.sections.map((item) => `${item.text}@${item.top}`).join(" / ") || "无"}`,
  );
  return data;
}

const git = gitInfo();

try {
  const ids = await productIds();

  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;
    const context = await makeContext(width, height);
    const page = await context.newPage();

    if (step("home")) {
      await page.goto("/", { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      measurements[`home-${size}`] = await page.evaluate(() => {
        const round = (value) => Math.round(value * 100) / 100;
        const photos = [...document.querySelectorAll(".studio-photo")].map((photo) => {
          const card = photo.closest(".lm-card, article");
          const img = photo.querySelector("img");
          const pBox = photo.getBoundingClientRect();
          const iBox = img?.getBoundingClientRect();
          return {
            title: card?.querySelector("h3, h2")?.textContent?.trim() ?? "",
            photoKind: photo.getAttribute("data-photo-kind"),
            boxWidth: round(pBox.width),
            imgWidth: iBox ? round(iBox.width) : null,
            imgRatio: iBox && pBox.width > 0 ? round(iBox.width / pBox.width) : null,
          };
        });
        return {
          viewport: { width: window.innerWidth, height: window.innerHeight },
          h1: document.querySelector("h1")?.textContent?.trim() ?? null,
          h1Count: document.querySelectorAll("h1").length,
          docHeight: Math.round(document.documentElement.scrollHeight),
          photos,
        };
      });
      await shot(page, `home-${size}`, { full: true });
    }

    if (step("catalog")) {
      await page.goto("/products", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      await measureCatalog(page, `catalog-${size}`);
      await shot(page, `catalog-${size}`);
      await shot(page, `catalog-${size}-full`, { full: true });
    }

    if (step("detail")) {
      for (const label of Object.keys(TARGETS)) {
        const target = ids[label];
        if (!target) {
          console.log(`  ! ${label} 未在目录中找到`);
          continue;
        }
        // `--only=detail` 跑全部三件；`--only=lamp,cup` 只跑指定商品。
        if (only.size && !only.has("detail") && !only.has(label)) continue;
        await page.goto(`/products/${target.id}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(520);
        await measureDetail(page, `detail-${label}-${size}`);
        await shot(page, `detail-${label}-${size}`, { full: true });
      }
    }

    await context.close();
  }
} finally {
  await browser.close();
  const report = {
    tag,
    web: WEB,
    env: process.env.QA_ENV ?? "demo",
    commit: git.commit,
    dirty: git.dirty,
    startedAt,
    finishedAt: new Date().toISOString(),
    shots,
    measurements,
  };
  await writeFile(join(outDir, "measurements.json"), JSON.stringify(report, null, 2));
  console.log(`\n截图 ${shots.length} 张 → ${outDir}`);
}
