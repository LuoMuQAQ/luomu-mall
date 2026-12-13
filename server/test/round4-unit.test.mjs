/**
 * 第四轮单元测试：商品专属素材清单、逐图来源校验、数量与规格的地址判定。
 *
 * 这些断言直接读仓库里的 `client/src/assets/products/catalog.json`，
 * 所以「加文件但忘了登记」「登记了但文件不存在」「写进本机绝对路径」都会在这里失败。
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import {
  frameByRole,
  frameIndexForSpec,
  frameNotice,
  mediaApplies,
  mediaEntry,
  mediaFrames,
  missingFrames,
} from "../../client/src/lib/productMediaSource.ts";
import { readQuickPick, resolveQuickPick } from "../../client/src/lib/pickRedirect.ts";

const repoRoot = new URL("../../", import.meta.url);
const catalog = JSON.parse(
  readFileSync(new URL("client/src/assets/products/catalog.json", repoRoot), "utf8"),
);

/* ── 素材清单的准入：与样板图同一把锁 ────────────────────────────── */

test("编码与默认封面同时吻合时才采用专属素材", () => {
  assert.equal(
    mediaApplies({ spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-06.svg" }),
    true,
  );
  assert.equal(
    mediaApplies({ spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-07.svg" }),
    false,
  );
  assert.equal(
    mediaApplies({ spuCode: "LM-SPU-06", coverUrl: "/uploads/merchant/real-lamp.webp" }),
    false,
  );
  assert.equal(mediaApplies({ spuCode: "QA5-0001", coverUrl: "/images/products/spu-06.svg" }), false);
  assert.equal(mediaApplies({ spuCode: null, coverUrl: "/images/products/spu-06.svg" }), false);
});

test("只有编码与封面都吻合才返回该商品的素材条目", () => {
  const entry = mediaEntry(catalog, { spuCode: "LM-SPU-07", coverUrl: "/images/products/spu-07.svg" });
  assert.equal(entry?.spuCode, "LM-SPU-07");
  assert.equal(
    mediaEntry(catalog, { spuCode: "LM-SPU-07", coverUrl: "/uploads/x.webp" }),
    undefined,
    "商家换过主图后不得继续用清单里的样图",
  );
  assert.equal(
    mediaEntry(catalog, { spuCode: "LM-SPU-99", coverUrl: "/images/products/spu-99.svg" }),
    undefined,
  );
});

test("画面顺序固定为 主图 → 局部 → 场景", () => {
  const frames = mediaFrames(catalog, {
    spuCode: "LM-SPU-11",
    coverUrl: "/images/products/spu-11.svg",
  });
  assert.deepEqual(
    frames.map((frame) => frame.role),
    ["hero", "detail", "scene"],
  );
  assert.equal(frameByRole(frames, "detail")?.id, "lm-spu-11-detail");
});

test("托盘使用独立玄关场景，清单中没有过时的缺图记录", () => {
  const product = { spuCode: "LM-SPU-07", coverUrl: "/images/products/spu-07.svg" };
  const frames = mediaFrames(catalog, product);
  assert.equal(frameByRole(frames, "scene")?.srcKey, "detail/tray-entryway.webp");
  const gaps = missingFrames(catalog, product);
  assert.equal(gaps.some((gap) => gap.role === "scene"), false);
});

/* ── 图旁说明：当前所选规格与这张图是什么关系 ────────────────────── */

test("已核实配色的实拍图写成实拍，不再叫示意", () => {
  const frame = { id: "x", role: "hero", srcKey: "k", origin: "photo", colors: ["米白"], colorVerified: true };
  const notice = frameNotice(frame, "米白");
  assert.equal(notice?.badge, "商品实拍");
  assert.match(notice.text, /米白/);
});

test("未核实的配色标成 AI 配色示意，不冒充实拍", () => {
  const frames = mediaFrames(catalog, {
    spuCode: "LM-SPU-06",
    coverUrl: "/images/products/spu-06.svg",
  });
  const hero = frameByRole(frames, "hero");
  const notice = frameNotice(hero, "米白");
  assert.equal(notice?.badge, "AI 配色示意");
  assert.match(notice.text, /实际颜色与细节以收到的商品为准/);
  assert.doesNotMatch(notice.text, /实拍图/);
});

test("选中没有对应画面的颜色时，说明图中实际是什么颜色并点明暂无实拍", () => {
  const frames = mediaFrames(catalog, {
    spuCode: "LM-SPU-06",
    coverUrl: "/images/products/spu-06.svg",
  });
  const notice = frameNotice(frameByRole(frames, "hero"), "墨黑");
  assert.equal(notice?.badge, "通用示意图");
  assert.equal(notice?.tone, "warning");
  assert.match(notice.text, /已选墨黑/);
  assert.match(notice.text, /图中为米白配色/);
  assert.match(notice.text, /该颜色暂无实拍/);
});

test("杯与托盘没有可核实的配色对应，任何规格都只给通用说明", () => {
  for (const [spuCode, color] of [
    ["LM-SPU-11", "岩灰"],
    ["LM-SPU-11", "墨黑"],
    ["LM-SPU-07", "米白"],
  ]) {
    const frames = mediaFrames(catalog, {
      spuCode,
      coverUrl: `/images/products/spu-${spuCode.slice(-2)}.svg`,
    });
    const notice = frameNotice(frameByRole(frames, "hero"), color);
    assert.equal(notice?.badge, "通用示意图", `${spuCode} ${color}`);
    assert.match(notice.text, new RegExp(`已选${color}`));
  }
});

test("场景和局部标注 AI 来源，不承诺同一实物或重复配色声明", () => {
  const frames = mediaFrames(catalog, {
    spuCode: "LM-SPU-11",
    coverUrl: "/images/products/spu-11.svg",
  });
  const detail = frameNotice(frameByRole(frames, "detail"), "米白");
  assert.equal(detail?.badge, "AI 局部示意");
  assert.doesNotMatch(detail.text, /同一件|当前选择|以收到/);

  const scene = frameNotice(frameByRole(frames, "scene"), "米白");
  assert.equal(scene?.badge, "AI 场景示意图");
  assert.doesNotMatch(scene.text, /当前选择|以收到/);
  assert.doesNotMatch(scene.text, /来源|重拍|正式售卖/);
});

test("商家上传的真实图不需要示意图说明", () => {
  assert.equal(
    frameNotice({ id: "u", role: "hero", srcKey: "k", origin: "uploaded" }, "米白"),
    null,
  );
});

test("按清单选择明确绑定的颜色，未登记的颜色回到首张", () => {
  const frames = mediaFrames(catalog, {
    spuCode: "LM-SPU-06",
    coverUrl: "/images/products/spu-06.svg",
  });
  assert.equal(frameIndexForSpec(frames, "米白"), 0);
  assert.equal(frames[frameIndexForSpec(frames, "墨黑")].id, "lm-spu-06-black");
  assert.equal(frameIndexForSpec(frames, "未知"), 0);
  assert.equal(
    frameIndexForSpec(
      [
        { role: "detail" },
        { role: "hero", colors: ["墨黑"], colorVerified: true },
      ],
      "墨黑",
    ),
    1,
  );
});

/* ── 地址里的数量必须配上规格：显式带 qty 缺 sku 一律要求重选 ──────── */

const lampSkus = [
  { id: 16, stock: 36, specSummary: "岩灰" },
  { id: 17, stock: 22, specSummary: "米白" },
  { id: 18, stock: 8, specSummary: "墨黑" },
];

test("只带 pick 时保持普通打开并预选第一件有货的规格", () => {
  const pick = readQuickPick(new URLSearchParams("pick=6"));
  const resolved = resolveQuickPick(pick, { id: 6, skus: lampSkus });
  assert.equal(resolved.status, "normal");
  assert.equal(resolved.skuId, 16);
  assert.equal(resolved.notice, "");
});

test("显式带了数量却缺少规格时，无论数量是否合法都必须先选规格", () => {
  for (const qty of ["0", "2", "1000", "1.5", "abc", ""]) {
    const pick = readQuickPick(new URLSearchParams(`pick=6&qty=${qty}`));
    const resolved = resolveQuickPick(pick, { id: 6, skus: lampSkus });
    assert.equal(resolved.status, "reselect", `qty=${qty || "(空)"}`);
    assert.equal(resolved.skuId, undefined, `qty=${qty || "(空)"} 不得自动代选颜色`);
    assert.equal(resolved.needsQuantityConfirm, false);
    assert.match(resolved.notice, /缺少规格信息/);
  }
});

/* ── 清单本身的自检 ──────────────────────────────────────────────── */

test("清单里每张图都有编码、用途、来源、尺寸，且文件真实存在", () => {
  for (const entry of catalog.products) {
    assert.match(entry.spuCode, /^LM-SPU-\d{2}$/);
    for (const frame of entry.frames) {
      assert.ok(["hero", "detail", "scene"].includes(frame.role), frame.id);
      assert.ok(frame.srcKey.startsWith("products/") || frame.srcKey.startsWith("detail/"), frame.id);
      assert.ok(frame.source, `${frame.id} 缺少来源`);
      assert.ok(Array.isArray(frame.pending) && frame.pending.length > 0, `${frame.id} 缺少待核实项`);
      assert.ok(frame.size?.length === 2, `${frame.id} 缺少尺寸`);
      const assetPath = frame.srcKey.startsWith("products/")
        ? new URL(`client/src/assets/${frame.srcKey}`, repoRoot)
        : new URL(`client/src/assets/${frame.srcKey}`, repoRoot);
      assert.ok(existsSync(assetPath), `${frame.id} 的图片文件不存在：${frame.srcKey}`);
    }
  }
});

test("清单里的尺寸与 webp 真实像素一致，不靠事后放大", () => {
  /** 读取 WEBP 的 VP8 / VP8L / VP8X 三种头，取真实像素尺寸。 */
  function webpSize(path) {
    const buffer = readFileSync(path);
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8 ") {
      return [buffer.readUInt16LE(26) & 0x3fff, buffer.readUInt16LE(28) & 0x3fff];
    }
    if (chunk === "VP8L") {
      const bits = buffer.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    if (chunk === "VP8X") {
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      return [width, height];
    }
    throw new Error(`未知的 WEBP 头：${chunk}`);
  }

  for (const entry of catalog.products) {
    for (const frame of entry.frames) {
      const actual = webpSize(new URL(`client/src/assets/${frame.srcKey}`, repoRoot));
      assert.deepEqual(actual, frame.size, `${frame.id} 的登记尺寸与文件不符`);
    }
  }
});

test("清单不记录本机绝对路径、凭据或生成工具日志", () => {
  const raw = readFileSync(new URL("client/src/assets/products/catalog.json", repoRoot), "utf8");
  assert.doesNotMatch(raw, /[A-Za-z]:[\\/]/);
  assert.doesNotMatch(raw, /api[_-]?key|secret|password|token/i);
  assert.doesNotMatch(raw, /\.log\b/);
});
