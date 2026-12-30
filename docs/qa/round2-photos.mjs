#!/usr/bin/env node
/**
 * 落木第二轮 · 商品图与颜色选择的对应关系（P0-2）。
 *
 * 断言四件事：
 *   1. 台灯、白釉杯切到其它颜色时，页面明确写出「商品示意图，已选…」，不用 CSS 滤镜伪造颜色；
 *   2. 主图有有意义的替代文本，缩略图保持装饰性空 alt；
 *   3. 编码不合规则或封面被换过时，不再借用样板棚拍图，改用真实封面；
 *   4. 样板图资源加载失败时回退到封面/占位，不会出现破图。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"; node docs/qa/round2-photos.mjs
 *
 * 结果写入 docs/qa/artifacts/round2/photos/（report.json + 截图）。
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
// 第四轮起默认仍写第二轮目录；本轮实测用 --out 指向 round4，不覆盖旧基线。
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round2/photos"));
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
const results = [];
const shots = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`  ${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function makePage() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
  return { context, page: await context.newPage() };
}

async function shot(page, name) {
  const file = join(outDir, `${name}.png`);
  await page.screenshot({ path: file, animations: "disabled" });
  shots.push({ name, file });
}

/** 主图区域的实际渲染信息。 */
async function stage(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".dtl-stage");
    const image = root?.querySelector("img");
    const note = document.querySelector(".dtl-photo-note");
    const spec = [...document.querySelectorAll(".dtl-spec")].find(
      (node) => node.getAttribute("aria-pressed") === "true",
    );
    return {
      hasImage: Boolean(image),
      src: image?.getAttribute("src") ?? null,
      alt: image?.getAttribute("alt") ?? null,
      loading: image?.getAttribute("loading") ?? null,
      filter: image ? getComputedStyle(image).filter : null,
      note: note?.textContent?.trim() ?? null,
      selectedSpec: spec?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      price: document.querySelector(".dtl-price")?.textContent?.trim() ?? null,
      thumbCount: document.querySelectorAll(".dtl-thumbs button").length,
      thumbAlts: [...document.querySelectorAll(".dtl-thumbs img")].map((node) => node.getAttribute("alt")),
    };
  });
}

async function resolveProduct(keyword) {
  const response = await fetch(`${WEB}/api/catalog/products?keyword=${encodeURIComponent(keyword)}&pageSize=5`);
  const payload = await response.json();
  return payload.items?.[0];
}

try {
  /* ── 台灯：切换颜色仍用同一张示意棚拍图，但必须写明已选颜色 ─── */
  const lamp = await resolveProduct("晨光调光台灯");
  const cup = await resolveProduct("白釉手冲咖啡杯");
  if (!lamp || !cup) throw new Error("当前数据缺少台灯或白釉杯，无法验证商品图。");

  {
    console.log("台灯 · 切换颜色");
    const { context, page } = await makePage();
    let detailRequests = 0;
    page.on("request", (request) => {
      if (new RegExp(`/api/catalog/products/${lamp.id}(?:\\?|$)`).test(request.url())) detailRequests += 1;
    });
    await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
    const initial = await stage(page);
    // 第四轮：三件样板改用 assets/products 下的单件素材；编码与封面不吻合时仍退回真实封面。
    check("台灯默认显示岩灰专属素材", initial.src?.includes("lm-spu-06-gray"), initial.src);
    check("台灯主图替代文本说明是商品图", /晨光调光台灯/.test(initial.alt ?? ""), initial.alt);
    check("主图说明标明图片来源", /通用示意图|AI 配色示意|商品示意图/.test(initial.note ?? ""), initial.note);
    check("默认不替顾客改选颜色", /岩灰/.test(initial.selectedSpec ?? ""), initial.selectedSpec);

    // 切到墨黑，价格、说明和专属素材一起变化。
    await page.locator('.dtl-spec:has-text("墨黑")').click();
    await page.waitForTimeout(250);
    const dark = await stage(page);
    check("墨黑使用独立示意图", dark.src?.includes("lm-spu-06-black") && dark.note?.includes("AI 配色示意"), dark.src);
    check("切换墨黑后已选文字与价格同步", /墨黑/.test(dark.selectedSpec ?? "") && dark.price !== initial.price, `${dark.selectedSpec} ${dark.price}`);
    check("切换墨黑后主图说明写明已选墨黑", /已选墨黑/.test(dark.note ?? ""), dark.note);
    check("主图替代文本带上已选颜色", /已选墨黑/.test(dark.alt ?? ""), dark.alt);
    check("没有用 CSS 滤镜伪造颜色", (dark.filter ?? "none") === "none", dark.filter);
    check("没有为主图新增一次详情请求", detailRequests === 1, `详情请求 ${detailRequests}`);
    // 第四轮图库是「主图 + 生活场景」两张，缩略图数量必须与实际画面数一致。
    check("多图时才渲染缩略图且数量与画面一致", dark.thumbCount === 2, `缩略图 ${dark.thumbCount}`);
    const thumbState = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll(".dtl-thumbs button")];
      return {
        pressed: buttons.filter((node) => node.getAttribute("aria-pressed") === "true").length,
        labels: buttons.map((node) => node.getAttribute("aria-label")),
      };
    });
    check("缩略图有且只有一个选中态", thumbState.pressed === 1, JSON.stringify(thumbState));
    await page.locator(".dtl-thumbs button").nth(1).click();
    await page.waitForTimeout(250);
    const switched = await stage(page);
    check("点击缩略图后主图换成第二张", switched.src !== dark.src, `${dark.src} → ${switched.src}`);
    await page.locator(".dtl-thumbs button").nth(0).click();
    await page.waitForTimeout(250);
    await shot(page, "lamp-dark");

    await page.locator('.dtl-spec:has-text("米白")').click();
    await page.waitForTimeout(200);
    const ivory = await stage(page);
    check("切换米白后说明同步为米白", /米白/.test(ivory.note ?? ""), ivory.note);
    check("米白使用原有主图并标明 AI 配色示意", ivory.src?.includes("lm-spu-06-hero") && ivory.note?.includes("AI 配色示意"), ivory.note);

    // 触屏与键盘：规格按钮可用 Tab 聚焦，焦点环可见
    const focusRing = await page.evaluate(async () => {
      const button = document.querySelector(".dtl-spec");
      button?.focus();
      await new Promise((done) => requestAnimationFrame(done));
      const style = getComputedStyle(button);
      return { outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle };
    });
    check(
      "规格按钮键盘聚焦时有可见焦点",
      focusRing.outlineStyle !== "none" || parseFloat(focusRing.outlineWidth) > 0,
      JSON.stringify(focusRing),
    );
    await context.close();
  }

  /* ── 白釉杯：同一条规则 ─────────────────────────────────────── */
  {
    console.log("白釉杯 · 切换颜色");
    const { context, page } = await makePage();
    await page.goto(`/products/${cup.id}`, { waitUntil: "networkidle" });
    await page.locator('.dtl-spec:has-text("墨黑")').click();
    await page.waitForTimeout(250);
    const cupStage = await stage(page);
    check("白釉杯切换颜色后说明写明已选", /已选墨黑/.test(cupStage.note ?? ""), cupStage.note);
    check("白釉杯主图使用该商品的专属素材", cupStage.src?.includes("lm-spu-11-hero"), cupStage.src);
    check("白釉杯替代文本包含已选颜色", /墨黑/.test(cupStage.alt ?? ""), cupStage.alt);
    await shot(page, "cup-dark");
    await context.close();
  }

  /* ── 不合规则的编码：不能借用样板图 ─────────────────────────── */
  {
    console.log("自定义商品 · 编码不合规则");
    const { context, page } = await makePage();
    await page.route(`**/api/catalog/products/${lamp.id}`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      // 模拟后台上传的临时商品：编码不符合 LM-SPU-XX，但封面仍是默认占位图路径。
      body.spuCode = "QA-CUSTOM-shu-desk";
      return route.fulfill({ response, json: body });
    });
    await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
    const custom = await stage(page);
    check("不合规则编码不套用专属素材", !custom.src?.includes("lm-spu-06-") && !custom.src?.includes("daily"), custom.src);
    check("不合规则编码回退到真实封面", (custom.src ?? "").includes("spu-06.svg"), custom.src);
    check("没有样板图说明", custom.note === null, custom.note);
    await shot(page, "custom-code");
    await context.close();
  }

  /* ── 商家换过封面：错配时用真实图 ───────────────────────────── */
  {
    console.log("错配封面 · 编码与封面不一致");
    const { context, page } = await makePage();
    await page.route(`**/api/catalog/products/${lamp.id}`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.coverUrl = "/images/products/spu-11.svg";
      return route.fulfill({ response, json: body });
    });
    await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
    const mismatch = await stage(page);
    check("错配封面不套用专属素材", !mismatch.src?.includes("lm-spu-06-") && !mismatch.src?.includes("daily"), mismatch.src);
    check("错配封面原样使用真实路径", (mismatch.src ?? "").includes("spu-11.svg"), mismatch.src);
    await shot(page, "cover-mismatch");
    await context.close();
  }

  /* ── 样板资源加载失败：回退到封面占位，不出现破图 ───────────── */
  {
    console.log("样板资源加载失败");
    const { context, page } = await makePage();
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      // 只打断 <img> 真正发出的图片请求；Vite 开发模式下 `?import` 是模块图的一部分，
      // 一并打断会让整个页面加载失败，测不到回退逻辑。
      if (/daily[^/]*\.webp|lm-spu-06-(hero|gray|black|detail)\.webp/.test(url) && !url.includes("import")) return route.abort();
      return route.continue();
    });
    await page.goto(`/products/${lamp.id}`, { waitUntil: "networkidle" });
    await page.locator(".dtl-gallery").waitFor({ state: "visible", timeout: 20_000 });
    await page.waitForTimeout(600);
    const fallback = await page.evaluate(() => {
      const stage = document.querySelector(".dtl-stage");
      const image = stage?.querySelector("img");
      return {
        studioPhotos: stage?.querySelectorAll(".studio-photo img").length ?? 0,
        coverImages: stage?.querySelectorAll("img").length ?? 0,
        src: image?.getAttribute("src") ?? null,
        broken: [...(stage?.querySelectorAll("img") ?? [])].some(
          (node) => node.complete && node.naturalWidth === 0,
        ),
      };
    });
    check("样板图失败时不再显示样板 img", fallback.studioPhotos === 0, `studio img ${fallback.studioPhotos}`);
    check("样板图失败时回退到封面路径", (fallback.src ?? "").includes("spu-06.svg"), fallback.src);
    check("回退后没有破图标记", fallback.coverImages > 0 && fallback.broken === false, JSON.stringify(fallback));
    await shot(page, "sample-failed");
    await context.close();
  }

  /* ── 目录与后台仍共用同一套判断 ─────────────────────────────── */
  {
    console.log("目录与后台缩略图");
    const { context, page } = await makePage();
    await page.goto("/products", { waitUntil: "networkidle" });
    const grid = await page.evaluate(() => ({
      studio: document.querySelectorAll(".lm-grid .studio-photo img").length,
      covers: document.querySelectorAll(".lm-grid .lm-img").length,
      firstAlt: document.querySelector(".lm-grid img")?.getAttribute("alt") ?? null,
    }));
    check("目录卡片使用样板棚拍图", grid.studio >= 12, `studio ${grid.studio} / cover ${grid.covers}`);
    check("目录卡片图片保持装饰性空 alt", (grid.firstAlt ?? "") === "", JSON.stringify(grid.firstAlt));
    await context.close();

    const admin = await makePage();
    await admin.page.goto("/admin", { waitUntil: "networkidle" });
    const status = await admin.page.evaluate(async (creds) => {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(creds),
      });
      return res.status;
    }, {
      email: process.env.QA_ADMIN_EMAIL ?? "admin@luomu.demo",
      password: process.env.QA_ADMIN_PASSWORD ?? "LuoMu@Admin2026",
    });
    if (status === 200) {
      await admin.page.goto("/admin/products", { waitUntil: "networkidle" });
      await admin.page.waitForTimeout(900);
      const labels = await admin.page.evaluate(() => ({
        labels: document.querySelectorAll(".studio-photo-label").length,
        samples: document.querySelectorAll(".studio-photo").length,
        unlabeled: [...document.querySelectorAll(".studio-photo")].filter(
          (node) => !node.querySelector(".studio-photo-label"),
        ).length,
      }));
      check("后台列表把样板图与真实图分开标注", labels.labels >= 1, `样板图标记 ${labels.labels} 个`);
      check(
        "后台每个样板缩略图都带来源标记",
        labels.unlabeled === 0 && labels.samples > 0,
        `样板 ${labels.samples} / 未标注 ${labels.unlabeled}`,
      );
      await shot(admin.page, "admin-products-photos");
    } else {
      check("后台缩略图可检查", false, `管理员登录 ${status}`);
    }
    await admin.context.close();
  }
} finally {
  await browser.close();
  const failed = results.filter((item) => !item.ok);
  await writeFile(
    join(outDir, "report.json"),
    JSON.stringify({ web: WEB, generatedAt: new Date().toISOString(), results, shots, failed: failed.length }, null, 2),
  );
  console.log(`\n检查项 ${results.length}，失败 ${failed.length}。截图 ${shots.length} 张 → ${outDir}`);
  if (failed.length) for (const item of failed) console.log(`  - ${item.name}${item.detail ? "：" + item.detail : ""}`);
  process.exitCode = failed.length ? 1 : 0;
}
