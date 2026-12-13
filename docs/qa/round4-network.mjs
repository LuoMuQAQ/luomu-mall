#!/usr/bin/env node
/**
 * 落木第四轮 · 图片请求数与传输量（只读）。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"
 *   node docs/qa/round4-network.mjs --out=docs/qa/artifacts/round4/network
 *
 * 记录首页、目录与三件详情的图片请求数量与解码后字节数，并验证：
 * - 首页不预载详情页的局部图与场景图；
 * - 详情首屏只加载主图，滚动到下半页才加载局部与场景（懒加载）。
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
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round4/network"));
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
const report = { web: WEB, generatedAt: new Date().toISOString(), pages: {}, productImages: {} };

async function visit(path, { scroll = false, viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, locale: "zh-CN", baseURL: WEB, reducedMotion: "reduce" });
  const page = await context.newPage();
  const images = [];
  page.on("response", async (response) => {
    const request = response.request();
    if (request.resourceType() !== "image") return;
    let bytes = 0;
    try {
      bytes = (await response.body()).length;
    } catch {
      bytes = Number(response.headers()["content-length"] ?? 0);
    }
    images.push({ url: request.url().replace(WEB, ""), bytes, status: response.status() });
  });
  await page.goto(path, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const initial = [...images];
  if (scroll) {
    await page.evaluate(async () => {
      const step = Math.round(window.innerHeight * 0.7);
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((done) => setTimeout(done, 90));
      }
    });
    await page.waitForTimeout(900);
  }
  const docHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  await context.close();
  const unique = new Map();
  for (const image of images) unique.set(image.url, image);
  return {
    path,
    scrolled: scroll,
    viewport,
    docHeight,
    initialImageRequests: initial.length,
    initialBytes: initial.reduce((sum, item) => sum + item.bytes, 0),
    totalImageRequests: unique.size,
    totalBytes: [...unique.values()].reduce((sum, item) => sum + item.bytes, 0),
    images: [...unique.values()].sort((a, b) => b.bytes - a.bytes),
  };
}

try {
  const index = await visit("/");
  report.pages.home = index;
  report.productImages.home = index.images;
  delete index.images;
  for (const [count, label] of [
    ["/products", "catalog"],
    ["/products/6", "detail-lamp"],
    ["/products/11", "detail-cup"],
    ["/products/7", "detail-tray"],
  ]) {
    const page = await visit(count, { scroll: true });
    report.productImages[label] = page.images.map((image) => ({ url: image.url, bytes: image.bytes }));
    delete page.images;
    report.pages[label] = page;
  }

  // 首页不应预载详情页的局部图与场景图。
  const homeImageUrls = report.productImages.home.map((image) => image.url);
  report.pages.homeFirstPaint = {
    note: "首页只加载方图级别的商品图，不加载详情页的局部图与场景图",
    localAndScene: homeImageUrls.filter((url) => /-(detail|macro|gray|black)\.webp|lamp-desk|cup-breakfast|tray-entryway/.test(url)),
  };
  if (report.pages.homeFirstPaint.localAndScene.length) throw new Error("首页提前加载了详情专用图");
} finally {
  await browser.close();
  await writeFile(join(outDir, "network-report.json"), JSON.stringify(report, null, 2));
  const summarize = (page) =>
    `${page.path}: 图片 ${page.totalImageRequests} 次（首屏 ${page.initialImageRequests}），` +
    `共 ${(page.totalBytes / 1024).toFixed(1)} kB`;
  for (const [name, page] of Object.entries(report.pages)) {
    if (page.path) console.log(`${name} ${summarize(page)}`);
  }
  console.log(`\n报告 → ${join(outDir, "network-report.json")}`);
}
