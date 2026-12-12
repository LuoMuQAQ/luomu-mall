#!/usr/bin/env node
/**
 * 落木第二轮 · 断点与横向溢出扫描。
 *
 * 在 12 个宽度下走一遍顾客端与后台的公开路由，报告：
 *   - 是否出现整页横向滚动；
 *   - 溢出元素（右边界超出视口 > 1px）的前 3 个；
 *   - 手机固定栏是否压住最后一个可交互控件。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"; node docs/qa/round2-breakpoints.mjs
 *   node docs/qa/round2-breakpoints.mjs --only=320,390 --routes=/
 *
 * 结果写入 docs/qa/artifacts/round2/breakpoints/breakpoints.json。
 */
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const outDir = join(here, "artifacts", "round2", "breakpoints");
await mkdir(outDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const widths = (arg("only", "320,375,390,680,681,768,920,921,1024,1080,1081,1280,1440,1920") ?? "")
  .split(",")
  .map(Number)
  .filter((value) => Number.isFinite(value) && value > 0);

const routes = [
  ["首页", "/"],
  ["目录", "/products"],
  ["目录·专题", "/products?topic=desk"],
  ["目录·搜索", "/products?keyword=%E5%8F%B0%E7%81%AF"],
  ["目录·分类", "/products?categoryId=2"],
  ["详情·台灯", "/products/6"],
  ["详情·白釉杯", "/products/11"],
  ["详情·非场景商品", "/products/7"],
  ["登录", "/login"],
  ["注册", "/register"],
  ["未找到", "/nope"],
  ["购物袋", "/cart"],
  ["我的订单", "/orders"],
  ["个人中心", "/account?tab=profile"],
  ["个人中心·地址", "/account?tab=addresses"],
  ["后台概览", "/admin"],
  ["后台商品", "/admin/products"],
  ["后台分类", "/admin/categories"],
  ["后台优惠券", "/admin/coupons"],
  ["后台订单", "/admin/orders"],
  ["后台顾客", "/admin/customers"],
  ["后台评价", "/admin/reviews"],
  ["后台日志", "/admin/logs"],
  ["后台邮件", "/admin/emails"],
];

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

const BUYER = {
  email: process.env.QA_BUYER_EMAIL ?? "buyer@luomu.demo",
  password: process.env.QA_BUYER_PASSWORD ?? "LuoMu@Buyer2026",
};
const ADMIN = {
  email: process.env.QA_ADMIN_EMAIL ?? "admin@luomu.demo",
  password: process.env.QA_ADMIN_PASSWORD ?? "LuoMu@Admin2026",
};

async function login(page, credentials) {
  const status = await page.evaluate(async (creds) => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, credentials);
  return status;
}

/** 量当前页面：整页横向溢出、溢出元素、固定栏遮挡。 */
async function measure(page) {
  // 先滚到底部，确认固定操作栏不会压住页面最后一条内容与页脚。
  await page.evaluate(async () => {
    const step = Math.round(window.innerHeight * 0.9);
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((done) => setTimeout(done, 45));
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((done) => setTimeout(done, 400));
  });
  await page.waitForTimeout(200);
  const data = await page.evaluate(() => {
    const viewport = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth - viewport;
    const offenders = [];
    for (const node of document.querySelectorAll("body *")) {
      const box = node.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      const overflow = Math.round(box.right - viewport);
      if (overflow > 1 && box.right > 0) {
        const style = getComputedStyle(node);
        if (style.position === "fixed" || style.visibility === "hidden" || style.display === "none") continue;
        offenders.push({
          tag: node.tagName.toLowerCase(),
          cls: (node.className && String(node.className).slice(0, 60)) || null,
          text: (node.textContent ?? "").trim().slice(0, 40),
          overflow,
        });
      }
      if (offenders.length > 40) break;
    }
    offenders.sort((left, right) => right.overflow - left.overflow);

    // 固定操作栏遮挡检查：在页面底部时，最后一个可见控件是否压到固定栏顶部。
    const bars = [".dtl-buybar", ".bag-bar", ".lm-checkout-sticky"]
      .map((selector) => document.querySelector(selector))
      .filter(Boolean);
    const bar = bars.find((node) => {
      const box = node.getBoundingClientRect();
      return box.height > 0 && node.dataset.hidden !== "true";
    });
    let occlusion = null;
    if (bar) {
      const barBox = bar.getBoundingClientRect();
      const barTop = barBox.top;
      const controls = [
        ...document.querySelectorAll("a[href], button:not([disabled]), input, select, textarea, summary"),
      ].filter((node) => {
        const box = node.getBoundingClientRect();
        return box.height > 0 && box.width > 0 && !bar.contains(node) && box.top < window.innerHeight;
      });
      const last = controls[controls.length - 1];
      if (last) {
        const box = last.getBoundingClientRect();
        occlusion = {
          bar: bar.className.slice(0, 40),
          barTop: Math.round(barTop),
          lastControl: (last.getAttribute("aria-label") ?? last.textContent ?? last.tagName).trim().slice(0, 30),
          lastBottom: Math.round(box.bottom),
          covered: box.bottom > barTop + 1,
        };
      }
    }
    return {
      viewport,
      docOverflow,
      offenders: offenders.slice(0, 3),
      occlusion,
      scrollHeight: document.documentElement.scrollHeight,
    };
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  return data;
}

const rows = [];
try {
  // 顾客与管理员各用一个长期会话：登录一次，之后只改视口，避免触发登录限流。
  const customerContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
  const customerPage = await customerContext.newPage();
  await customerPage.goto("/", { waitUntil: "networkidle" });
  const buyerStatus = await login(customerPage, BUYER);
  console.log(`  · 顾客会话 ${buyerStatus === 200 ? "已建立" : `登录失败 ${buyerStatus}`}`);

  const adminContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/admin", { waitUntil: "networkidle" });
  const adminStatus = await login(adminPage, ADMIN);
  console.log(`  · 管理员会话 ${adminStatus === 200 ? "已建立" : `登录失败 ${adminStatus}`}`);

  for (const width of widths) {
    const height = width <= 480 ? 844 : width <= 900 ? 1024 : 900;
    for (const page of [customerPage, adminPage]) {
      await page.setViewportSize({ width, height });
    }
    for (const [name, path] of routes) {
      const isAdmin = path.startsWith("/admin");
      const page = isAdmin ? adminPage : customerPage;
      if (isAdmin && adminStatus !== 200) {
        rows.push({ width, name, path, skipped: `管理员登录 ${adminStatus}` });
        continue;
      }
      await page.goto(path, { waitUntil: "networkidle" });
      await page.waitForTimeout(isAdmin ? 700 : 450);
      const data = await measure(page);
      rows.push({ width, name, path, ...data });
      const flag = data.docOverflow > 1 ? "✗" : "✓";
      const noted = data.docOverflow > 1 ? ` 溢出 ${data.docOverflow}px ${JSON.stringify(data.offenders[0])}` : "";
      const occluded = data.occlusion?.covered ? ` ⚠ 固定栏压住 ${data.occlusion.lastControl}` : "";
      console.log(`  ${flag} ${width}px ${name}${noted}${occluded}`);
    }
  }
  await customerContext.close();
  await adminContext.close();
} finally {
  await browser.close();
  const overflowed = rows.filter((row) => (row.docOverflow ?? 0) > 1);
  const occluded = rows.filter((row) => row.occlusion?.covered);
  await writeFile(
    join(outDir, "breakpoints.json"),
    JSON.stringify(
      {
        web: WEB,
        generatedAt: new Date().toISOString(),
        widths,
        routeCount: routes.length,
        checked: rows.length,
        overflowed: overflowed.length,
        occluded: occluded.length,
        rows,
      },
      null,
      2,
    ),
  );
  console.log(
    `\n检查 ${rows.length} 个组合（${widths.length} 个宽度 × ${routes.length} 条路由）；横向溢出 ${overflowed.length} 个，固定栏遮挡 ${occluded.length} 个。`,
  );
  for (const row of overflowed) console.log(`  ✗ ${row.width}px ${row.name}：${row.docOverflow}px ${JSON.stringify(row.offenders[0])}`);
  for (const row of occluded) console.log(`  ⚠ ${row.width}px ${row.name}：${row.occlusion.lastControl}`);
  process.exitCode = overflowed.length || occluded.length ? 1 : 0;
}
