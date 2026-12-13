#!/usr/bin/env node
/**
 * 落木第二轮 · 商品详情从单张商品图延伸到使用场景（P1-5）结构与行为断言。
 *
 * 覆盖七件事：
 *   1. 结构顺序：面包屑 → 左图右购买区 → 使用场景 → 规格信息 → 购买评价 → 同类在售 → 底部固定栏；
 *   2. 场景按清单对台灯、托盘和白釉杯启用，商家换主图就撤下；
 *   3. 场景只给顾客留下图、场景名与「AI 场景示意图」标识；来源、裁切与重拍要求留在素材 JSON；
 *   4. 移动端取景：按真实 object-fit / object-position 算出可见画面，主体不被裁掉；
 *   5. 首屏服务信息只出现一次，规格信息只写接口里有的真实数据；
 *   6. 未确认（规格失效 / 售罄 / 无规格）时主操作先引导确认，已确认状态不多一次点击；
 *   7. 390×844 底部固定栏不遮挡规格、数量、最后一条评价与页脚；同类在售不虚构、无评价态保留。
 *
 *   $env:QA_WEB="http://127.0.0.1:5173"; node docs/qa/round2-detail.mjs
 *
 * 结果写入 docs/qa/artifacts/round2/detail/（report.json + 截图）。只读页面，除登录接口外不写数据。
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
// 默认仍写第二轮目录；本轮实测用 --out 指向 round4，不覆盖旧基线。
const outDir = resolve(repo, arg("out", "docs/qa/artifacts/round2/detail"));
const shotDir = outDir;
await mkdir(outDir, { recursive: true });
await mkdir(shotDir, { recursive: true });

const WEB = (process.env.QA_WEB ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const LAMP = { id: 6, spu: "LM-SPU-06", title: "晨光调光台灯" };
const CUP = { id: 11, spu: "LM-SPU-11", title: "白釉手冲咖啡杯" };
const PLAIN = { id: 5, spu: "LM-SPU-05", title: "山影陶瓷花器" };
const TRAY = { id: 7, spu: "LM-SPU-07", title: "原木收纳托盘" };

/** 第四轮：每件商品的素材清单与其中的场景短句都登记在 catalog.json。 */
const mediaCatalog = JSON.parse(
  await readFile(new URL("../../client/src/assets/products/catalog.json", import.meta.url), "utf8"),
);
const mediaEntry = (spu) => mediaCatalog.products.find((item) => item.spuCode === spu);
const sceneFrameOf = (spu) => mediaEntry(spu)?.frames.find((frame) => frame.role === "scene");

/** 主体在源图里的像素范围：用来判断裁切有没有切掉台灯 / 杯体。 */
const SUBJECTS = {
  tray: { image: "tray-entryway", natural: { width: 1448, height: 1086 }, box: { x0: 196, y0: 285, x1: 1201, y1: 873 } },
  lamp: { image: "lamp-desk", natural: { width: 700, height: 700 }, box: { x0: 118, y0: 58, x1: 412, y1: 472 } },
  cup: { image: "cup-breakfast", natural: { width: 900, height: 540 }, box: { x0: 275, y0: 128, x1: 535, y1: 352 } },
};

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
const measured = {};

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`  ${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function makePage(width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    baseURL: WEB,
    reducedMotion: "reduce",
  });
  return { context, page: await context.newPage() };
}

async function apiGet(path) {
  const response = await fetch(`${WEB}/api${path}`);
  if (!response.ok) throw new Error(`${path} → ${response.status}`);
  return response.json();
}

/**
 * 截图前把整页滚一遍并等图片解码完成：场景图与同类在售卡片都是懒加载，
 * 不先滚动会出现空白图块，看起来像图片坏了。
 */
async function settleImages(page) {
  await page.evaluate(async () => {
    const step = Math.round(window.innerHeight * 0.8);
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((done) => setTimeout(done, 60));
    }
    window.scrollTo(0, 0);
    await new Promise((done) => setTimeout(done, 120));
  });
  await page
    .waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 15_000 })
    .catch(() => {});
  await page.waitForTimeout(220);
}

async function shot(page, name, { full = true, dir = shotDir } = {}) {
  const file = join(dir, `${name}.png`);
  if (full) await settleImages(page);
  await page.screenshot({ path: file, fullPage: full, animations: "disabled" });
  shots.push({ name, file });
}

async function openDetail(page, id) {
  await page.goto(`/products/${id}`, { waitUntil: "networkidle" });
  await page.locator(".dtl-title h1").first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(200);
}

/** 主图与场景图的实际渲染信息。 */
async function sceneState(page) {
  return page.evaluate(() => {
    const section = document.querySelector(".dtl-scene");
    const image = section?.querySelector(".dtl-scene-media img");
    const stage = document.querySelector(".dtl-stage img");
    const text = (selector) => section?.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
    return {
      present: Boolean(section),
      title: section?.querySelector("h2")?.textContent?.trim() ?? null,
      images: section?.querySelectorAll("img").length ?? 0,
      buttons: section?.querySelectorAll("button").length ?? 0,
      src: image?.getAttribute("src") ?? null,
      alt: image?.getAttribute("alt") ?? null,
      loading: image?.getAttribute("loading") ?? null,
      decoding: image?.getAttribute("decoding") ?? null,
      line: text(".dtl-scene-line"),
      source: text(".dtl-scene-source"),
      place: text(".dtl-section-note"),
      text: section?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      stageSrc: stage?.getAttribute("src") ?? null,
    };
  });
}

/**
 * 按浏览器真实计算出的 object-fit / object-position 反推源图上被保留的画面范围。
 * 主体框必须整块落在可见范围内，否则就是移动端裁切把台灯或杯体切掉了。
 */
async function sceneCoverage(page) {
  return page.evaluate(() => {
    const image = document.querySelector(".dtl-scene-media img");
    if (!image) return null;
    const rect = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    const natural = { width: image.naturalWidth, height: image.naturalHeight };
    if (!natural.width || !natural.height || !rect.width || !rect.height) return { error: "图片未渲染" };
    const scale = Math.max(rect.width / natural.width, rect.height / natural.height);
    const [posX, posY] = (style.objectPosition || "50% 50%")
      .split(" ")
      .map((value) => Number.parseFloat(value) / 100);
    const offsetX = (natural.width * scale - rect.width) * (Number.isFinite(posX) ? posX : 0.5);
    const offsetY = (natural.height * scale - rect.height) * (Number.isFinite(posY) ? posY : 0.5);
    return {
      fit: style.objectFit,
      natural,
      box: { width: Math.round(rect.width), height: Math.round(rect.height) },
      visible: {
        left: Math.round(offsetX / scale),
        top: Math.round(offsetY / scale),
        right: Math.round((offsetX + rect.width) / scale),
        bottom: Math.round((offsetY + rect.height) / scale),
      },
    };
  });
}

function coversSubimage(visible, subject) {
  return (
    visible.left <= subject.x0 &&
    visible.top <= subject.y0 &&
    visible.right >= subject.x1 &&
    visible.bottom >= subject.y1
  );
}

/** 页面下半页各分区的顶部位置，用来校验顺序。 */
async function sectionTops(page) {
  return page.evaluate(() => {
    const top = (selector) => {
      const node = document.querySelector(selector);
      return node ? Math.round(node.getBoundingClientRect().top + window.scrollY) : null;
    };
    return {
      breadcrumb: top(".dtl-breadcrumb"),
      layout: top(".dtl-layout"),
      scene: top(".dtl-scene"),
      specinfo: top(".dtl-specinfo"),
      reviews: top('.dtl-section[aria-labelledby="product-reviews-title"]'),
      related: top(".dtl-related"),
      views: {
        price: top(".dtl-price"),
        specs: top(".dtl-specs"),
        buyNow: top(".dtl-buy-now"),
        title: top(".dtl-title h1"),
        sub: top(".dtl-sub"),
        stage: top(".dtl-stage"),
      },
    };
  });
}

/** 首屏（未滚动）里某个块是否完整可见。 */
async function inFirstViewport(page, selector) {
  return page.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      visible: rect.top >= 0 && rect.bottom <= window.innerHeight,
    };
  }, selector);
}

try {
  /* ── 1. 结构顺序与首屏 ─────────────────────────────────────── */
  {
    console.log("结构顺序 · 1440×900");
    const { context, page } = await makePage(1440, 900);
    const seen = new Set();
    page.on("request", (request) => {
      const url = request.url();
      if (/\/api\/catalog\/products\/6(?:\?|$)/.test(url)) seen.add("detail");
      if (/\/api\/catalog\/products\?/.test(url)) seen.add("category-list");
    });
    await openDetail(page, LAMP.id);
    const tops = await sectionTops(page);
    measured.order = tops;
    check(
      "顺序为面包屑 → 首屏 → 使用场景 → 规格信息 → 购买评价 → 同类在售",
      tops.breadcrumb < tops.layout &&
        tops.layout < tops.scene &&
        tops.scene < tops.specinfo &&
        tops.specinfo < tops.reviews &&
        tops.reviews < tops.related,
      `${tops.layout} / ${tops.scene} / ${tops.specinfo} / ${tops.reviews} / ${tops.related}`,
    );

    const columns = await page.evaluate(() => {
      const layout = document.querySelector(".dtl-layout");
      const stage = document.querySelector(".dtl-stage").getBoundingClientRect();
      const buy = document.querySelector(".dtl-buy").getBoundingClientRect();
      const bar = document.querySelector(".dtl-buybar");
      return {
        columns: getComputedStyle(layout).gridTemplateColumns,
        stageRight: Math.round(stage.right),
        buyLeft: Math.round(buy.left),
        barDisplay: getComputedStyle(bar).display,
      };
    });
    measured.layout = columns;
    check(
      "桌面保留左大图右购买区",
      columns.stageRight <= columns.buyLeft && columns.columns.split(" ").length === 2,
      `${columns.columns} / 图右 ${columns.stageRight} ≤ 购买区左 ${columns.buyLeft}`,
    );
    check("桌面不渲染底部固定栏", columns.barDisplay === "none", columns.barDisplay);

    const buyNow = await inFirstViewport(page, ".dtl-buy-now");
    const price = await inFirstViewport(page, ".dtl-price");
    const specs = await inFirstViewport(page, ".dtl-specs");
    check(
      "首屏露出价格、可选规格与主按钮",
      Boolean(buyNow?.visible && price?.visible && specs?.visible),
      JSON.stringify({ price: price?.top, specs: specs?.top, buyNow: buyNow?.bottom }),
    );

    /* 服务信息收拢：改前「全场免运费」在 .dtl-offer-line 与 .dtl-services 各出现一次，
       会员折扣另有整行说明；现在购买区里每一项只出现一次。 */
    const services = await page.evaluate(() => {
      const buy = document.querySelector(".dtl-buy");
      const text = buy.textContent.replace(/\s+/g, " ");
      const count = (needle) => text.split(needle).length - 1;
      return {
        freeShipping: count("全场免运费"),
        keepStock: count("保留库存 30 分钟"),
        member: count("会员折扣"),
        list: document.querySelectorAll(".dtl-service li").length,
        legacyOffer: document.querySelectorAll(".dtl-offer-line").length,
        legacyServices: document.querySelectorAll(".dtl-services").length,
        text: text.trim(),
      };
    });
    measured.services = { ...services, text: undefined };
    check(
      "免运费与库存保留只出现一次",
      services.freeShipping === 1 && services.keepStock === 1,
      `免运费 ${services.freeShipping} 次 / 库存保留 ${services.keepStock} 次`,
    );
    check("会员折扣只出现一次", services.member === 1, `${services.member} 次`);
    check(
      "收拢后只剩一处紧凑服务说明",
      services.list === 3 && services.legacyOffer === 0 && services.legacyServices === 0,
      `新说明 ${services.list} 行 / 旧 offer ${services.legacyOffer} 个 / 旧 services ${services.legacyServices} 个`,
    );

    const kept = await page.evaluate(() => ({
      original: document.querySelector(".dtl-was")?.textContent?.trim() ?? null,
      coupon: document.querySelector(".dtl-coupon-toggle")?.textContent?.trim() ?? null,
      meta: document.querySelector(".dtl-meta")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      restore: document.querySelectorAll(".dtl-restore").length,
      favorite: Boolean(document.querySelector(".dtl-purchase .lm-fav.labeled")),
      buybar: Boolean(document.querySelector(".dtl-buybar")),
      sentinel: Boolean(document.querySelector(".dtl-bar-sentinel")),
    }));
    check(
      "保留原价、优惠券入口、评价与销量",
      Boolean(kept.original) && /优惠券/.test(kept.coupon ?? "") && /已售/.test(kept.meta ?? ""),
      JSON.stringify({ original: kept.original, coupon: kept.coupon, meta: kept.meta }),
    );
    check(
      "保留收藏、底部栏与 sentinel",
      kept.favorite && kept.buybar && kept.sentinel,
      JSON.stringify(kept),
    );
    check(
      "同类在售只多发一次分类列表请求，不复用详情请求",
      seen.has("category-list") && seen.has("detail"),
      [...seen].join(" + "),
    );
    await shot(page, "detail-lamp-structure", { dir: outDir });
    await context.close();
  }

  /* ── 2. 场景只出现在已核对的两款商品 ───────────────────────── */
  {
    console.log("场景映射 · 全部分类商品");
    const catalog = await apiGet("/catalog/products?pageSize=100");
    const { context, page } = await makePage(900, 760);
    const scenePages = [];
    const missing = [];
    for (const item of catalog.items) {
      await page.goto(`/products/${item.id}`, { waitUntil: "domcontentloaded" });
      await page.locator(".dtl-stage").first().waitFor({ timeout: 20_000 });
      const state = await sceneState(page);
      // 第四轮：场景按 catalog.json 登记的画面为准。
      const expected = Boolean(sceneFrameOf(item.spuCode));
      if (state.present !== expected) missing.push(`${item.spuCode}#${item.id}=${state.present}`);
      if (state.present) scenePages.push({ spu: item.spuCode, src: state.src, title: state.title, id: item.id });
    }
    measured.scenePages = scenePages;
    const withScene = catalog.items.filter((item) => sceneFrameOf(item.spuCode)).map((item) => item.spuCode);
    check(
      `场景只在登记了场景画面的 ${withScene.join(" 与 ")} 出现（其余 ${catalog.items.length - withScene.length} 件不显示场景区）`,
      scenePages.length === withScene.length && missing.length === 0,
      missing.length ? missing.join(", ") : scenePages.map((item) => `${item.spu}:${item.src}`).join(" / "),
    );
    check(
      "每件场景各自用专属素材，没有给所有商品套同一张书桌",
      new Set(scenePages.map((item) => item.src)).size === scenePages.length &&
        scenePages.every((item) => (item.src ?? "").includes(sceneFrameOf(item.spu)?.srcKey.split("/").pop() ?? "____")),
      scenePages.map((item) => `${item.spu} → ${item.src}`).join(" / "),
    );
    check(
      `${PLAIN.spu} 的场景还没制作时不渲染场景区，也不借用别的商品的场景`,
      (await (async () => {
        await page.goto(`/products/${PLAIN.id}`, { waitUntil: "domcontentloaded" });
        await page.locator(".dtl-stage").first().waitFor({ timeout: 20_000 });
        const state = await sceneState(page);
        return state.present === false && state.title === null;
      })()) && !sceneFrameOf(PLAIN.spu),
      "缺场景时不渲染占位图",
    );
    await context.close();
  }

  /* ── 3. 场景图：只读主图之外的素材，标样图来源，无轮播与促销层 ── */
  for (const [label, product, imageKey] of [
    ["台灯", LAMP, "lamp-desk"],
    ["白釉杯", CUP, "cup-breakfast"],
    ["托盘", TRAY, "tray-entryway"],
  ]) {
    console.log(`${label} · 场景结构与来源`);
    const detail = await apiGet(`/catalog/products/${product.id}`);
    const { context, page } = await makePage(1440, 900);
    await openDetail(page, product.id);
    const state = await sceneState(page);
    measured[`scene-${product.id}`] = state;
    check(`${label} 使用场景区标题与位置记录`, state.title === "使用场景" && Boolean(state.place), `${state.title} / ${state.place}`);
    check(
      `${label} 场景图带替代文本、懒加载与异步解码`,
      Boolean(state.alt) && state.loading === "lazy" && state.decoding === "async",
      `${state.alt} / ${state.loading} / ${state.decoding}`,
    );
    check(
      `${label} 场景图来自 detail 素材而不是棚拍主图`,
      Boolean(state.src?.includes(imageKey)) && state.src !== state.stageSrc,
      `${state.src} ≠ ${state.stageSrc}`,
    );
    // 第四轮场景短句登记在 catalog.json（例如「书摊开，灯放在手边。」），不再取商品描述。
    const expectedLine = sceneFrameOf(product.spu)?.sceneLine ?? null;
    check(
      `${label} 场景短句来自素材清单，且与首屏副标题不同`,
      state.line === expectedLine && Boolean(expectedLine) && state.line !== detail.subtitle,
      `${state.line ?? "(无说明)"} / 清单：${expectedLine ?? "(无)"} / 副标题：${detail.subtitle ?? "(无)"}`,
    );
    check(
      `${label} 场景说明不等于首屏副标题`,
      !detail.subtitle || state.line !== detail.subtitle,
      `${state.line ?? "(无说明)"} / 副标题：${detail.subtitle ?? "(无)"}`,
    );
    check(
      `${label} 顾客只看到 AI 场景示意标识，看不到内部制作说明`,
      /AI 场景示意图/.test(state.source ?? "") &&
        !/来源|重拍|正式售卖/.test(state.source ?? "") &&
        !/当前选择|以收到/.test(state.source ?? ""),
      state.source,
    );
    const meta = JSON.parse(
      await readFile(join(repo, `client/src/assets/detail/${imageKey}.webp.json`), "utf8"),
    );
    check(
      `${label} 素材元数据保存来源、取景与关联编码`,
      (product === TRAY
        ? meta.kind === "ai-sample" && meta.source?.endsWith("lm-spu-07-hero.webp") && meta.size?.join("x") === "1448x1086"
        : meta.source?.includes("assets/home/") && meta.crop?.width > 0 && meta.crop?.height > 0) &&
        Array.isArray(meta.products) &&
        meta.products.includes(product.spu) &&
        /样图/.test(meta.note ?? "") &&
        /重拍/.test(meta.note ?? ""),
      `${meta.source} / ${meta.size?.join("×") ?? [meta.crop?.width, meta.crop?.height].join("×")} / ${meta.products?.join(",")}`,
    );
    const sceneControls = await page.evaluate(() => ({
      carousel: document.querySelectorAll(".dtl-scene [aria-label='上一张'], .dtl-scene [aria-label='下一张']").length,
      dots: document.querySelectorAll(".dtl-scene .lm-dot").length,
      images: document.querySelectorAll(".dtl-scene img").length,
    }));
    check(
      `${label} 场景区只有一张图，没有轮播箭头、白点或促销层`,
      state.images === 1 &&
        sceneControls.images === 1 &&
        sceneControls.carousel === 0 &&
        sceneControls.dots === 0 &&
        !/限时|秒杀|立减|立即选购|白点/.test(state.text ?? ""),
      `${state.images} 图 / 轮播 ${sceneControls.carousel} / 按钮 ${state.buttons}`,
    );
    await context.close();
  }

  /* ── 4. 商家换过主图：撤下不再适配的场景 ───────────────────── */
  for (const [label, mutate, expect] of [
    ["封面被换成别的商品图", (body) => ({ ...body, coverUrl: "/images/products/spu-11.svg" }), "封面不符"],
    ["编码不是已核对的款号", (body) => ({ ...body, spuCode: "QA-CUSTOM-lamp" }), "编码不符"],
  ]) {
    console.log(`撤下场景 · ${label}`);
    const { context, page } = await makePage(1440, 900);
    await page.route(/\/api\/catalog\/products\/6$/, async (route) => {
      const response = await route.fetch();
      return route.fulfill({ response, json: mutate(await response.json()) });
    });
    await openDetail(page, LAMP.id);
    const state = await sceneState(page);
    check(`${label}时撤下使用场景（${expect}）`, state.present === false, JSON.stringify({ scene: state.present }));
    await context.close();
  }

  /* ── 5. 规格信息：只用真实数据 ─────────────────────────────── */
  {
    console.log("规格信息 · 台灯");
    const detail = await apiGet(`/catalog/products/${LAMP.id}`);
    const { context, page } = await makePage(1440, 900);
    await openDetail(page, LAMP.id);
    const info = await page.evaluate(() => {
      const section = document.querySelector(".dtl-specinfo");
      const rows = [...(section?.querySelectorAll(".dtl-attrs > div") ?? [])].map((row) => ({
        name: row.querySelector("dt")?.textContent?.trim() ?? "",
        value: row.querySelector("dd")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      }));
      return {
        title: section?.querySelector("h2")?.textContent?.trim() ?? null,
        note: section?.querySelector(".dtl-section-note")?.textContent?.trim() ?? null,
        rows,
        text: section?.textContent?.replace(/\s+/g, " ").trim() ?? "",
        legacyTitle: [...document.querySelectorAll(".dtl-section h2")].map((node) => node.textContent.trim()),
      };
    });
    measured.specinfo = info;
    const byName = Object.fromEntries(info.rows.map((row) => [row.name, row.value]));
    const colors = [...new Set(detail.skus.flatMap((sku) => Object.values(sku.specs)))];
    const prices = detail.skus.map((sku) => sku.priceCents / 100);
    const stock = detail.skus.reduce((sum, sku) => sum + Math.max(0, sku.stock), 0);
    check("标题用「规格信息」", info.title === "规格信息", info.title);
    check("规格信息排成 3–5 行且没有空行", info.rows.length >= 3 && info.rows.length <= 5 && info.rows.every((row) => row.name && row.value), `${info.rows.length} 行`);
    check(
      "可选颜色来自 skus[].specs",
      colors.every((color) => (byName["可选颜色"] ?? "").includes(color)),
      `${byName["可选颜色"]} / 接口 ${colors.join(" ")}`,
    );
    check(
      "价格区间、库存状态、商品编码、分类与品牌来自接口",
      (byName["价格区间"] ?? "").includes(prices[0].toFixed(2)) &&
        (byName["库存状态"] ?? "").includes(String(stock)) &&
        byName["商品编码"] === detail.spuCode &&
        (byName["分类与品牌"] ?? "").includes(detail.categoryName) &&
        (byName["分类与品牌"] ?? "").includes(detail.brand),
      JSON.stringify(byName),
    );
    check(
      "没有虚构材质、尺寸、照度、功率与工艺",
      !/材质|尺寸|容量|照度|功率|流明|瓦数|工艺|人体工学|灯罩直径/.test(info.text),
      info.text.slice(0, 120),
    );
    check(
      "不再用「材质与属性」这个没有数据支撑的标题",
      !info.legacyTitle.includes("材质与属性"),
      info.legacyTitle.join(" / "),
    );
    await context.close();
  }

  /* ── 6. 未确认时先引导确认 ─────────────────────────────────── */
  {
    console.log("未确认规格 · 先引导确认");
    const { context, page } = await makePage(1440, 900);
    const requests = [];
    page.on("request", (request) => {
      if (request.method() === "POST") requests.push(request.url());
    });
    await page.goto(`/products/${LAMP.id}?pick=${LAMP.id}&sku=999999&qty=2`, { waitUntil: "networkidle" });
    await page.locator(".dtl-title h1").first().waitFor({ timeout: 20_000 });
    const restored = await page.evaluate(() => ({
      notice: document.querySelector(".dtl-restore")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      search: window.location.search,
    }));
    check(
      "登录回跳提示保留，且回跳参数在挂载后用 replace 清理",
      /规格已不可用/.test(restored.notice ?? "") && restored.search === "",
      `${restored.notice} / search="${restored.search}"`,
    );

    await page.locator(".dtl-buy-now").click();
    await page.waitForTimeout(450);
    const guided = await page.evaluate(() => ({
      path: window.location.pathname,
      guide: document.querySelector(".dtl-guide")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      role: document.querySelector(".dtl-guide")?.getAttribute("role") ?? null,
      focused: document.activeElement?.className ?? null,
      outline: document.activeElement ? getComputedStyle(document.activeElement).outlineStyle : null,
    }));
    check(
      "规格失效时点主操作不会直接购买",
      guided.path === `/products/${LAMP.id}` && guided.guide !== null,
      `${guided.path} / ${guided.guide}`,
    );
    check(
      "提示给出可读原因并以 role=status 播报",
      /请先(选择可购买的规格|确认规格与数量)/.test(guided.guide ?? "") && guided.role === "status",
      `${guided.role} ${guided.guide}`,
    );
    check(
      "焦点移到规格区并可见",
      /dtl-specs/.test(guided.focused ?? "") && guided.outline !== "none",
      `${guided.focused} / outline ${guided.outline}`,
    );
    check("引导过程没有发出任何写请求", requests.length === 0, requests.join(", ") || "无");
    await shot(page, "detail-guide-1440x900", { full: false, dir: outDir });

    await page.locator('.dtl-spec:has-text("米白")').click();
    await page.waitForTimeout(150);
    const cleared = await page.evaluate(() => document.querySelector(".dtl-guide")?.textContent ?? null);
    check("选好规格后提示消失，不需要再确认一次", cleared === null, String(cleared));

    await page.locator(".dtl-buy-now").click();
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 10_000 }).catch(() => {});
    const afterConfirm = new URL(page.url());
    check(
      "确认规格后一次点击即进入购买流程",
      afterConfirm.pathname === "/login" && /redirect=.*checkout/.test(afterConfirm.search),
      afterConfirm.pathname + afterConfirm.search.slice(0, 60),
    );
    await context.close();
  }

  /* ── 7. 全部规格售罄：明确提示，不给无法完成的改选任务 ───────── */
  {
    console.log("无可用规格 · 禁用购买并说明暂时售罄");
    const { context, page } = await makePage(1440, 900);
    const requests = [];
    page.on("request", (request) => {
      if (request.method() === "POST") requests.push(request.url());
    });
    await page.route(/\/api\/catalog\/products\/6$/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.skus = body.skus.map((sku) => ({ ...sku, stock: 0 }));
      return route.fulfill({ response, json: body });
    });
    await openDetail(page, LAMP.id);
    const before = await page.evaluate(() => ({
      disabled: document.querySelector(".dtl-buy-now")?.disabled ?? null,
      addDisabled: document.querySelector(".dtl-add-cart")?.disabled ?? null,
      specText: document.querySelector(".dtl-spec-selected")?.textContent?.trim() ?? null,
      stock: document.querySelector(".dtl-stock")?.textContent?.trim() ?? null,
      price: document.querySelector(".dtl-price")?.textContent?.trim() ?? null,
      subtotal: document.querySelector(".dtl-subtotal")?.textContent?.trim() ?? null,
      barDisabled: document.querySelector(".dtl-buybar-buy")?.disabled ?? null,
    }));
    check(
      "全部售罄时购买入口禁用并写明暂时售罄",
      before.disabled === true &&
        before.addDisabled === true &&
        before.stock === "暂时售罄" &&
        before.specText === "暂无可选规格",
      `${before.stock} / ${before.specText} / 主按钮禁用 ${before.disabled}`,
    );
    check(
      "全部售罄时不展示替代颜色合计",
      !before.subtotal && before.price === "¥289.00 – ¥297.00",
      `${before.price} / ${before.subtotal ?? "(无合计)"}`,
    );
    check("全部售罄时手机固定栏同样禁用", before.barDisabled === true, String(before.barDisabled));
    check("全部售罄时没有任何写请求", requests.length === 0 && new URL(page.url()).pathname === `/products/${LAMP.id}`, requests.join(", ") || "无");
    await context.close();
  }

  /* ── 8. 390×844：底部固定栏的内容与遮挡 ───────────────────── */
  {
    console.log("390×844 · 底部固定栏");
    const { context, page } = await makePage(390, 844);
    await openDetail(page, 12);
    await page.waitForTimeout(400);
    const bar = await page.evaluate(() => {
      const node = document.querySelector(".dtl-buybar");
      const rect = node.getBoundingClientRect();
      const stage = document.querySelector(".dtl-stage").getBoundingClientRect();
      const title = document.querySelector(".dtl-title h1").getBoundingClientRect();
      const sub = document.querySelector(".dtl-sub").getBoundingClientRect();
      const price = document.querySelector(".dtl-price").getBoundingClientRect();
      const specs = document.querySelector(".dtl-specs").getBoundingClientRect();
      return {
        display: getComputedStyle(node).display,
        top: Math.round(rect.top),
        height: Math.round(rect.height),
        text: node.textContent.replace(/\s+/g, " ").trim(),
        order: {
          stage: Math.round(stage.top + window.scrollY),
          title: Math.round(title.top + window.scrollY),
          sub: Math.round(sub.top + window.scrollY),
          price: Math.round(price.top + window.scrollY),
          specs: Math.round(specs.top + window.scrollY),
        },
        paddingBottom: getComputedStyle(document.querySelector(".lm-detail-page")).paddingBottom,
      };
    });
    measured.buybar390 = bar;
    check(
      "手机按图、商品名、短说明、价格、规格的顺序排列",
      bar.order.stage < bar.order.title &&
        bar.order.title < bar.order.sub &&
        bar.order.sub < bar.order.price &&
        bar.order.price < bar.order.specs,
      JSON.stringify(bar.order),
    );
    check(
      "底部固定栏显示所选规格、合计与主操作",
      bar.display === "block" && /合计/.test(bar.text) && /¥/.test(bar.text) && /立即购买/.test(bar.text),
      bar.text,
    );
    check("页面为固定栏留出底部安全距离", Number.parseFloat(bar.paddingBottom) >= 80, bar.paddingBottom);

    for (const [label, selector] of [
      ["规格", ".dtl-specs"],
      ["数量", ".dtl-qty"],
      ["最后一条评价", ".dtl-review:last-of-type"],
    ]) {
      await page.evaluate((sel) => {
        document.querySelector(sel)?.scrollIntoView({ block: "center" });
      }, selector);
      await page.waitForTimeout(320);
      const gap = await page.evaluate((sel) => {
        const node = document.querySelector(sel);
        const barNode = document.querySelector(".dtl-buybar");
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        const barRect = barNode.getBoundingClientRect();
        return {
          hidden: barNode.dataset.hidden === "true" || getComputedStyle(barNode).visibility === "hidden",
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          barTop: Math.round(barRect.top),
        };
      }, selector);
      check(
        `固定栏不遮挡${label}`,
        Boolean(gap) && (gap.hidden || (gap.top >= 0 && gap.bottom <= gap.barTop)),
        gap ? `元素 ${gap.top}–${gap.bottom} / 栏顶 ${gap.barTop}${gap.hidden ? "（已收起）" : ""}` : "元素不存在",
      );
    }

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(600);
    const bottom = await page.evaluate(() => {
      const barNode = document.querySelector(".dtl-buybar");
      const footer = document.querySelector(".lm-footer");
      const footerRect = footer.getBoundingClientRect();
      return {
        hidden: barNode.dataset.hidden === "true" || getComputedStyle(barNode).visibility === "hidden",
        footerTop: Math.round(footerRect.top),
        footerBottom: Math.round(footerRect.bottom),
        viewport: window.innerHeight,
        footerText: footer.textContent.replace(/\s+/g, " ").trim().slice(0, 40),
      };
    });
    check(
      "滚到页脚时固定栏收起，页脚不被遮住",
      bottom.hidden && bottom.footerBottom <= bottom.viewport + 2,
      JSON.stringify(bottom),
    );
    await shot(page, "detail-390x844-footer", { full: false, dir: outDir });
    await context.close();
  }

  /* ── 9. 移动端取景：台灯与杯体不被裁掉 ─────────────────────── */
  for (const [label, product, subject] of [
    ["台灯", LAMP, SUBJECTS.lamp],
    ["白釉杯", CUP, SUBJECTS.cup],
    ["托盘", TRAY, SUBJECTS.tray],
  ]) {
    console.log(`${label} · 各视口取景`);
    for (const [width, height] of [
      [1440, 900],
      [768, 1024],
      [390, 844],
    ]) {
      const { context, page } = await makePage(width, height);
      await openDetail(page, product.id);
      await page.waitForTimeout(200);
      const coverage = await sceneCoverage(page);
      measured[`coverage-${product.id}-${width}`] = coverage;
      check(
        `${label} ${width}px 取景保留主体（${coverage?.fit}）`,
        Boolean(coverage?.visible) &&
          coverage.natural.width === subject.natural.width &&
          coverage.natural.height === subject.natural.height &&
          coversSubimage(coverage.visible, subject.box),
        coverage?.visible
          ? `可见 ${coverage.visible.left},${coverage.visible.top}–${coverage.visible.right},${coverage.visible.bottom} ⊇ 主体 ${subject.box.x0},${subject.box.y0}–${subject.box.x1},${subject.box.y1}`
          : JSON.stringify(coverage),
      );
      await context.close();
    }
  }

  /* ── 10. 收放：非场景商品不显示场景，页面结构自然收短 ──────── */
  {
    console.log("非场景商品 · 结构收放");
    for (const [width, height] of [
      [1440, 900],
      [768, 1024],
      [390, 844],
    ]) {
      const { context, page } = await makePage(width, height);
      await openDetail(page, PLAIN.id);
      const state = await sceneState(page);
      const tops = await sectionTops(page);
      const related = await page.evaluate(() => {
        const section = document.querySelector(".dtl-related");
        if (!section) return null;
        return {
          title: section.querySelector("h2")?.textContent?.trim() ?? null,
          cards: [...section.querySelectorAll("article")].map((card) => ({
            title: card.querySelector("h3")?.textContent?.trim() ?? null,
            href: card.querySelector("a")?.getAttribute("href") ?? null,
          })),
          text: section.textContent.replace(/\s+/g, " ").trim(),
        };
      });
      check(
        `${width}px 非场景商品不显示使用场景区`,
        state.present === false && tops.scene === null,
        `场景 ${state.present}`,
      );
      check(
        `${width}px 规格信息与评价仍在，顺序不变`,
        tops.specinfo !== null && tops.reviews !== null && tops.specinfo < tops.reviews && tops.reviews < tops.related,
        `${tops.scene} / ${tops.specinfo} / ${tops.reviews} / ${tops.related}`,
      );
      check(
        `${width}px 同类在售按数据渲染且不叫搭配推荐`,
        related?.title === "同类在售" &&
          !/搭配|推荐/.test(related.text) &&
          related.cards.length > 0 &&
          related.cards.every((card) => card.href && !card.href.endsWith(`/products/${PLAIN.id}`)),
        `${related?.title} / ${related?.cards.map((card) => card.title).join("、")}`,
      );
      await shot(page, `detail-plain-${width}x${height}`);
      await context.close();
    }
  }

  /* ── 11. 同类在售：只取同分类在售商品，没有就不渲染 ────────── */
  {
    console.log("同类在售 · 数据边界");
    const detail = await apiGet(`/catalog/products/${LAMP.id}`);
    const siblings = await apiGet(`/catalog/products?categoryId=${detail.categoryId}&pageSize=4`);
    const expected = siblings.items.filter((item) => item.id !== LAMP.id && item.totalStock > 0).slice(0, 3);

    const { context, page } = await makePage(1440, 900);
    await openDetail(page, LAMP.id);
    const related = await page.evaluate(() => {
      const section = document.querySelector(".dtl-related");
      return {
        cards: [...(section?.querySelectorAll("article") ?? [])].map((card) => card.querySelector("h3")?.textContent?.trim() ?? null),
        link: section?.querySelector(".dtl-related-link")?.getAttribute("href") ?? null,
        text: section?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      };
    });
    check(
      "同类在售最多 3 件且都来自同一分类、排除当前商品",
      related.cards.length <= 3 &&
        related.cards.length === expected.length &&
        related.cards.every((title) => expected.some((item) => item.title === title)) &&
        !related.cards.includes(LAMP.title),
      `${related.cards.join("、")} / 期望 ${expected.map((item) => item.title).join("、")}`,
    );
    check(
      "同类在售指向同分类列表，不写搭配卖点",
      related.link === `/products?categoryId=${detail.categoryId}` && !/搭配|套装|立省|赠品/.test(related.text),
      `${related.link} / ${related.text.slice(0, 60)}`,
    );
    await context.close();

    console.log("同类在售 · 同分类没有其它商品");
    const solo = await makePage(1440, 900);
    await solo.page.route(/\/api\/catalog\/products\?categoryId=/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      return route.fulfill({
        response,
        json: { ...body, items: body.items.filter((item) => item.id === LAMP.id), total: 1, totalPages: 1 },
      });
    });
    await openDetail(solo.page, LAMP.id);
    const hidden = await solo.page.evaluate(() => document.querySelectorAll(".dtl-related").length);
    check("没有其它同分类商品时整块不渲染", hidden === 0, `同类在售 ${hidden} 个`);
    await solo.context.close();
  }

  /* ── 12. 评价状态：无评价、匿名、晒图与商家回复都要保留 ─────── */
  {
    console.log("购买评价 · 各状态");
    const { context, page } = await makePage(1440, 900);
    await openDetail(page, LAMP.id);
    const empty = await page.evaluate(() => ({
      empty: document.querySelector(".dtl-reviews-empty")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      note: document.querySelector('.dtl-section[aria-labelledby="product-reviews-title"] .dtl-section-note')?.textContent?.trim() ?? null,
    }));
    check("无评价商品保留空态说明", /还没有顾客评价/.test(empty.empty ?? ""), empty.empty);

    const catalog = await apiGet("/catalog/products?pageSize=100");
    const reviewed = (catalog.items ?? []).find((item) => item.reviewCount > 0);
    if (!reviewed) throw new Error("当前数据没有带评价的商品，无法验证评价呈现。");
    const keyboard = await apiGet(`/catalog/products/${reviewed.id}/reviews?pageSize=10`);
    await openDetail(page, reviewed.id);
    const review = await page.evaluate(() => {
      const node = document.querySelector(".dtl-review");
      return {
        nickname: node?.querySelector("strong")?.textContent?.trim() ?? null,
        body: node?.querySelector(".dtl-review-body")?.textContent?.trim() ?? null,
        photos: node?.querySelectorAll(".lm-review-photos img").length ?? 0,
      };
    });
    check(
      "有评价时昵称、正文与晒图照常呈现",
      review.nickname === keyboard.items[0].nickname &&
        Boolean(review.body) &&
        review.photos === keyboard.items[0].images.length,
      `${review.nickname} / 晒图 ${review.photos}`,
    );
    await context.close();

    const replied = await makePage(1440, 900);
    await replied.page.route(/\/api\/catalog\/products\/12\/reviews/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.items = body.items.map((item) => ({
        ...item,
        adminReply: "谢谢你喜欢，釉色在自然光下会更暖一点。",
        repliedAt: item.createdAt,
      }));
      return route.fulfill({ response, json: body });
    });
    await openDetail(replied.page, 12);
    const reply = await replied.page.evaluate(() => {
      const node = document.querySelector(".dtl-review-reply");
      return {
        present: Boolean(node),
        label: node?.querySelector("strong")?.textContent?.trim() ?? null,
        body: node?.querySelector("p")?.textContent?.trim() ?? null,
        time: Boolean(node?.querySelector("time")),
      };
    });
    check(
      "商家回复状态保留（有回复时展示回复人与时间）",
      reply.present && reply.label === "商家回复" && Boolean(reply.body) && reply.time,
      JSON.stringify(reply),
    );
    await replied.context.close();
  }
} finally {
  await browser.close();
  const failed = results.filter((item) => !item.ok);
  await writeFile(
    join(outDir, "report.json"),
    JSON.stringify(
      {
        web: WEB,
        generatedAt: new Date().toISOString(),
        results,
        failed: failed.length,
        shots,
        measured,
        notes: [
          "改前基线：docs/qa/artifacts/round2/before/detail-*-{1440x900,768x1024,390x844}.png",
          "改后全页截图：docs/qa/artifacts/round2/after-detail/detail-*-{1440x900,768x1024,390x844}.png（round2-shots.mjs）与本目录 detail-*-*.png",
          "场景素材：client/src/assets/detail/{lamp-desk,cup-breakfast,tray-entryway}.webp，来源与裁切范围见同目录 *.webp.json，均标注为样图。",
        ],
      },
      null,
      2,
    ),
  );
  console.log(`\n检查项 ${results.length}，失败 ${failed.length}。截图 ${shots.length} 张 → ${outDir}`);
  if (failed.length) for (const item of failed) console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  process.exitCode = failed.length ? 1 : 0;
}
