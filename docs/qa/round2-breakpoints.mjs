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
const argOf = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const outDir = resolve(repo, argOf("out", "docs/qa/artifacts/round3/breakpoints"));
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
  ["详情·无场景商品", "/products/5"],
  ["详情·场景待补拍", "/products/7"],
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

async function login(page, credentials, endpoint = "/api/auth/login") {
  const status = await page.evaluate(async ({ creds, endpoint }) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, { creds: credentials, endpoint });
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
const fixedRows = [];
const fixedAnomalies = [];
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
  const adminStatus = await login(adminPage, ADMIN, "/api/admin/auth/login");
  console.log(`  · 管理员会话 ${adminStatus === 200 ? "已建立" : `登录失败 ${adminStatus}`}`);

  if (!process.env.QA_FIXED_ONLY) {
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
  }
  /* ── 固定栏专项：在栏可见时测详情、购物袋与结算 ─────────────── */
  const barState = (page, selector) =>
    page.evaluate((sel) => {
      const node = document.querySelector(sel);
      if (!node) return { present: false, visible: false };
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return {
        present: true,
        display: style.display,
        visible: style.display !== "none" && style.visibility !== "hidden" && rect.height > 0,
        hidden: node.dataset.hidden === "true",
        top: Math.round(rect.top),
        height: Math.round(rect.height),
      };
    }, selector);
  const wait = (ms) => customerPage.waitForTimeout(ms);

  async function addCartFixture() {
    if (process.env.QA_ALLOW_WRITES !== "1") return { status: "跳过", reason: "购物袋为空且未允许写入" };
    return customerPage.evaluate(async () => {
      const detail = await (await fetch("/api/catalog/products/6")).json();
      const sku = detail.skus?.find((item) => item.stock > 0);
      if (!sku) return { status: "跳过", reason: "没有在售规格" };
      const response = await fetch("/api/cart/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skuId: sku.id, quantity: 1 }),
      });
      return { status: response.ok ? "已写入" : `失败 ${response.status}`, skuId: sku.id };
    });
  }

  /** 把目标滚到视口中间，量它是否落在固定栏上方。 */
  async function measureAboveBar(page, label, selector) {
    const target = page.locator(selector).first();
    if (!(await target.count())) {
      fixedRows.push({ kind: label, width: page.viewportSize().width, status: "跳过", reason: "目标不存在" });
      return;
    }
    await target.scrollIntoViewIfNeeded().catch(() => {});
    await page.evaluate(
      (sel) => document.querySelector(sel)?.scrollIntoView({ block: "center" }),
      selector,
    );
    await wait(220);
    const data = await page.evaluate((sel) => {
      const node = document.querySelector(sel);
      const bar = document.querySelector(".dtl-buybar, .bag-bar, .lm-checkout-sticky");
      const nodeRect = node?.getBoundingClientRect();
      const barRect = bar?.getBoundingClientRect();
      return {
        bottom: Math.round(nodeRect?.bottom ?? 0),
        barTop: Math.round(barRect?.top ?? 0),
        covered: Boolean(nodeRect && barRect && nodeRect.bottom > barRect.top + 1),
      };
    }, selector);
    const width = page.viewportSize().width;
    fixedRows.push({ kind: label, width, ...data, status: data.covered ? "失败" : "通过" });
    if (data.covered) fixedAnomalies.push(`${width}px ${label}：目标底 ${data.bottom} 越过栏顶 ${data.barTop}`);
  }

  if (!process.env.QA_SKIP_FIXED_BAR) {
    for (const width of widths.filter((value) => value <= 1280)) {
      const height = width <= 480 ? 844 : width <= 900 ? 1024 : 900;
      await customerPage.setViewportSize({ width, height });

      // 详情：栏可见时测规格、数量、评价；滚到页脚时按设计收起。
      await customerPage.goto("/products/6", { waitUntil: "networkidle" });
      await customerPage.locator(".dtl-title h1").waitFor({ timeout: 20_000 });
      await wait(350);
      const detailBar = await barState(customerPage, ".dtl-buybar");
      // 详情固定购买栏只在 ≤680 的窄屏出现；681–1280 使用页内购买区。
      const detailBarExpected = width <= 680;
      if (!detailBar.visible) {
        if (detailBarExpected) {
          fixedRows.push({ kind: "详情固定栏", width, status: "异常", reason: "预期有固定栏但未显示" });
          fixedAnomalies.push(`${width}px 详情固定栏未显示`);
        } else {
          fixedRows.push({
            kind: "详情固定栏",
            width,
            status: "不适用",
            reason: "当前宽度使用页内购买区，没有固定栏",
          });
        }
      } else {
        await measureAboveBar(customerPage, "详情规格", ".dtl-specs");
        await measureAboveBar(customerPage, "详情数量", ".dtl-qty");
        const lastReview = (await customerPage.locator(".dtl-review:last-child, .dtl-reviews-empty").count())
          ? ".dtl-review:last-child, .dtl-reviews-empty"
          : "[aria-labelledby=product-reviews-title]";
        await measureAboveBar(customerPage, "详情评价", lastReview);
        await customerPage.screenshot({
          path: join(outDir, `${width}-detail-bar.png`),
          animations: "disabled",
        });
        await customerPage.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await wait(450);
        const collapsed = await barState(customerPage, ".dtl-buybar");
        fixedRows.push({
          kind: "详情页脚收起",
          width,
          status: collapsed.hidden ? "通过" : "失败",
          detail: JSON.stringify(collapsed),
        });
        if (!collapsed.hidden) fixedAnomalies.push(`${width}px 详情页脚固定栏未收起`);
      }

      if (width <= 920) {
        // 购物袋：栏可见时测最后一个可操作控件。
        await customerPage.goto("/cart", { waitUntil: "networkidle" });
        await wait(500);
        let cartItems = await customerPage.locator(".bag-item").count();
        let fixture = null;
        if (!cartItems) {
          fixture = await addCartFixture();
          if (fixture.status === "已写入") {
            await customerPage.reload({ waitUntil: "networkidle" });
            cartItems = await customerPage.locator(".bag-item").count();
          }
        }
        const bagBar = await barState(customerPage, ".bag-bar");
        if (!bagBar.visible) {
          fixedRows.push({
            kind: "购物袋固定栏",
            width,
            status: cartItems ? "异常" : "跳过",
            reason: cartItems ? "预期有固定栏但未显示" : `购物袋为空（${fixture?.reason ?? "无条目"}）`,
          });
          if (cartItems) fixedAnomalies.push(`${width}px 购物袋固定栏未显示`);
        } else if (!cartItems) {
          fixedRows.push({ kind: "购物袋最后控件", width, status: "跳过", reason: "购物袋为空" });
        } else {
          await measureAboveBar(customerPage, "购物袋最后控件", ".bag-item:last-of-type .bag-del");
          await customerPage.screenshot({
            path: join(outDir, `${width}-cart-bar.png`),
            animations: "disabled",
          });
          if (width === 320 || width === 390) {
            const qtyInput = customerPage.locator(".bag-item:last-of-type .lm-qty input").first();
            if (await qtyInput.count()) {
              const origQty = await qtyInput.inputValue();
              await qtyInput.fill("1.5");
              await qtyInput.blur();
              await wait(180);
              await customerPage.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
              await wait(200);
              const errProbe = await customerPage.evaluate(() => {
                const del = document.querySelector(".bag-item:last-of-type .bag-del");
                const bar = document.querySelector(".bag-bar");
                const errNote = document.querySelector(".bag-bar-note.is-error");
                const submit = document.querySelector(".bag-bar-submit");
                const delRect = del?.getBoundingClientRect();
                const barRect = bar?.getBoundingClientRect();
                return {
                  docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                  hasBarErrorNote: Boolean(errNote && errNote.getBoundingClientRect().height > 0),
                  submitDisabled: Boolean(submit?.disabled),
                  bottom: Math.round(delRect?.bottom ?? 0),
                  barTop: Math.round(barRect?.top ?? 0),
                  covered: Boolean(delRect && barRect && delRect.bottom > barRect.top + 1),
                };
              });
              const ok =
                errProbe.docOverflow <= 1 &&
                errProbe.hasBarErrorNote &&
                errProbe.submitDisabled &&
                !errProbe.covered;
              fixedRows.push({
                kind: "购物袋数量异常栏",
                width,
                ...errProbe,
                status: ok ? "通过" : "失败",
              });
              if (!ok) {
                fixedAnomalies.push(
                  `${width}px 购物袋数量异常栏：overflow=${errProbe.docOverflow}, covered=${errProbe.covered}, note=${errProbe.hasBarErrorNote}`,
                );
              }
              await customerPage.screenshot({
                path: join(outDir, `${width}-cart-bar-error.png`),
                animations: "disabled",
              });
              await qtyInput.fill(origQty || "1");
              await qtyInput.blur();
              await wait(260);
            }
          }
        }

        // 结算：真实进入时测地址、费用展开、备注聚焦和提交按钮。
        if (cartItems) {
          const go = customerPage.locator(".bag-bar-submit:visible").first();
          if (await go.count()) {
            await go.click();
            await customerPage
              .waitForURL((url) => url.pathname === "/checkout", { timeout: 20_000 })
              .catch(() => {});
          }
          const checkoutUrl = new URL(customerPage.url());
          if (checkoutUrl.pathname !== "/checkout") {
            fixedRows.push({
              kind: "结算页",
              width,
              status: "跳过",
              reason: `未能进入结算页（${checkoutUrl.pathname}${checkoutUrl.search}）`,
            });
          } else {
            await customerPage
              .locator(".lm-sticky-submit:visible")
              .waitFor({ timeout: 20_000 })
              .catch(() => {});
            await wait(900);
            const amount = customerPage.locator(".lm-sticky-amount:visible").first();
            if (await amount.count()) await amount.click();
            await wait(250);
            const fee = await customerPage.evaluate(() => {
              const panel = document.querySelector("#checkout-sticky-panel");
              const submit = document.querySelector(".lm-sticky-submit");
              const bar = document.querySelector(".lm-checkout-sticky");
              const barRect = bar?.getBoundingClientRect();
              const submitRect = submit?.getBoundingClientRect();
              const center = submitRect ? { x: submitRect.left + submitRect.width / 2, y: submitRect.top + submitRect.height / 2 } : null;
              const hit = center ? document.elementFromPoint(center.x, center.y) : null;
              return {
                href: location.pathname + location.search,
                panel: Boolean(panel && panel.getBoundingClientRect().height > 0),
                panelText: panel?.textContent?.replace(/\s+/g, " ").trim().slice(0, 60) ?? null,
                submitVisible: Boolean(submitRect && submitRect.height > 0),
                submitReachable: Boolean(hit && (hit === submit || submit?.contains(hit))),
                barTop: Math.round(barRect?.top ?? 0),
                submitBottom: Math.round(submitRect?.bottom ?? 0),
              };
            });
            fixedRows.push({ kind: "结算费用展开", width, ...fee, status: fee.panel ? "通过" : "失败" });
            await customerPage.screenshot({
              path: join(outDir, `${width}-checkout-bar.png`),
              animations: "disabled",
            });
            // 费用面板展开后覆盖正文，收起再操作备注。
            if (await amount.count()) await amount.click();
            await wait(220);
            const remark = customerPage.locator(".chk-remark summary").first();
            if (await remark.count()) {
              await remark.evaluate((node) => node.scrollIntoView({ block: "center" }));
              await wait(220);
              await remark.click();
              await wait(200);
              const textarea = customerPage.locator(".chk-remark-field textarea").first();
              await textarea.focus();
              const focus = await customerPage.evaluate(() => {
                const node = document.querySelector(".chk-remark-field textarea");
                const bar = document.querySelector(".lm-checkout-sticky");
                const rect = node?.getBoundingClientRect();
                const barRect = bar?.getBoundingClientRect();
                return {
                  focused: document.activeElement === node,
                  bottom: Math.round(rect?.bottom ?? 0),
                  barTop: Math.round(barRect?.top ?? 0),
                  covered: Boolean(rect && barRect && rect.bottom > barRect.top + 1),
                };
              });
              fixedRows.push({ kind: "结算备注聚焦", width, ...focus, status: focus.focused && !focus.covered ? "通过" : "失败" });
              if (!focus.focused || focus.covered) fixedAnomalies.push(`${width}px 结算备注聚焦不可用`);
            }
            fixedRows.push({
              kind: "结算提交按钮",
              width,
              status: fee.submitReachable ? "通过" : "失败",
              detail: JSON.stringify({ href: fee.href, bottom: fee.submitBottom, barTop: fee.barTop }),
            });
            if (!fee.submitReachable) fixedAnomalies.push(`${width}px 结算提交按钮不可达`);
          }
        }
      }
    }
  }

  await customerContext.close();
  await adminContext.close();
} finally {
  await browser.close();
  const overflowed = rows.filter((row) => (row.docOverflow ?? 0) > 1);
  const occluded = rows.filter((row) => row.occlusion?.covered);
  if (!process.env.QA_FIXED_ONLY) await writeFile(
    join(outDir, "breakpoints.json"),
    JSON.stringify(
      {
        web: WEB,
        commit,
        dirty,
        startedAt,
        finishedAt: new Date().toISOString(),
        widths,
        routeCount: routes.length,
        checked: rows.length,
        overflowed: overflowed.length,
        occluded: occluded.length,
        rows,
        fixedBar: {
          checked: fixedRows.length,
          failed: fixedRows.filter((row) => row.status === "失败").length,
          skipped: fixedRows.filter((row) => row.status === "跳过" || row.status === "不适用").length,
          anomalies: fixedAnomalies,
          rows: fixedRows,
        },
      },
      null,
      2,
    ),
  );
  const fixedFailed = fixedRows.filter((row) => row.status === "失败");
  const fixedSkipped = fixedRows.filter((row) => row.status === "跳过" || row.status === "不适用");
  await writeFile(join(outDir, "fixed-bar.json"), JSON.stringify({ commit, dirty, fixedRows, fixedAnomalies }, null, 2)).catch(() => {});
  if (!process.env.QA_FIXED_ONLY) console.log(
    `\n检查 ${rows.length} 个组合（${widths.length} 个宽度 × ${routes.length} 条路由）；横向溢出 ${overflowed.length} 个，固定栏遮挡 ${occluded.length} 个。`,
  );
  console.log(
    `固定栏专项 ${fixedRows.length} 项：通过 ${fixedRows.filter((row) => row.status === "通过").length}，失败 ${fixedFailed.length}，跳过 ${fixedSkipped.length}。`,
  );
  for (const row of fixedFailed) console.log(`  ✗ ${row.width}px ${row.kind}${row.reason ? `：${row.reason}` : ""}`);
  for (const row of fixedSkipped) console.log(`  · ${row.width}px ${row.kind}：${row.reason ?? "跳过"}`);
  for (const row of overflowed) console.log(`  ✗ ${row.width}px ${row.name}：${row.docOverflow}px ${JSON.stringify(row.offenders[0])}`);
  for (const row of occluded) console.log(`  ⚠ ${row.width}px ${row.name}：${row.occlusion.lastControl}`);
  process.exitCode = overflowed.length || occluded.length || fixedFailed.length || fixedAnomalies.length ? 1 : 0;
}
