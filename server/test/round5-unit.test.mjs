/**
 * 第五轮单元测试：商家相册优先级、去重与隔离、多图配色切换与说明去重、
 * 独立近摄尺寸校验与单图/四宫格分支区分。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildProductGallery,
  frameByRole,
  frameIndexForSpec,
  frameNotice,
  mediaFrames,
} from "../../client/src/lib/productMediaSource.ts";
import { productPhotoSource } from "../../client/src/lib/productPhotoSource.ts";

const repoRoot = new URL("../../", import.meta.url);
const catalog = JSON.parse(
  readFileSync(new URL("client/src/assets/products/catalog.json", repoRoot), "utf8"),
);
const resolveTestUrl = (srcKey) => `/assets/${srcKey}`;

/* ── 1. 商家相册优先矩阵（第五轮第五节 1） ─────────────────────────── */

test("真实商家封面与相册均存在时：封面优先、按商家顺序去重，撤掉 AI 演示素材", () => {
  const res = buildProductGallery(
    {
      id: 6,
      spuCode: "LM-SPU-06",
      title: "晨光调光台灯",
      coverUrl: "/uploads/cover.webp",
      gallery: ["/uploads/a.webp", "/uploads/cover.webp", "/uploads/b.webp", "/uploads/a.webp"],
    },
    catalog,
    resolveTestUrl,
    "米白",
  );
  assert.equal(res.mode, "uploaded");
  assert.equal(res.hasMerchantUploads, true);
  assert.deepEqual(
    res.galleryImages.map((item) => item.url),
    ["/uploads/cover.webp", "/uploads/a.webp", "/uploads/b.webp"],
  );
  assert.deepEqual(res.viewerFrames.map((item) => item.url), [
    "/uploads/cover.webp",
    "/uploads/a.webp",
    "/uploads/b.webp",
  ]);
  assert.equal(res.detailFrame, undefined);
  assert.equal(res.sceneFrame, undefined);
  assert.ok(res.galleryImages.every((item) => item.origin === "uploaded" && item.notice === null));
  assert.ok(res.galleryImages.every((item) => item.colors === null));
});

test("默认占位封面与真实相册同时存在时：首张有效商家图优先，不把默认 SVG 塞进相册", () => {
  const res = buildProductGallery(
    {
      id: 6,
      spuCode: "LM-SPU-06",
      title: "晨光调光台灯",
      coverUrl: "/images/products/spu-06.svg",
      gallery: ["  ", "/uploads/real-1.webp", "/images/products/spu-06.svg", "/uploads/real-2.webp"],
    },
    catalog,
    resolveTestUrl,
    "岩灰",
  );
  assert.equal(res.mode, "uploaded");
  assert.deepEqual(
    res.galleryImages.map((item) => item.url),
    ["/uploads/real-1.webp", "/uploads/real-2.webp"],
  );
  assert.equal(res.sceneFrame, undefined, "有商家实拍时不得混入 AI 场景");
  assert.equal(res.detailFrame, undefined, "有商家实拍时不得混入 AI 局部");
});

test("封面为空仅有商家相册时：首张有效图作主图，其余正常切换", () => {
  const res = buildProductGallery(
    {
      id: 11,
      spuCode: "LM-SPU-11",
      title: "白釉手冲咖啡杯",
      coverUrl: null,
      gallery: ["/uploads/cup-1.webp", "/uploads/cup-2.webp"],
    },
    catalog,
    resolveTestUrl,
  );
  assert.equal(res.mode, "uploaded");
  assert.deepEqual(
    res.galleryImages.map((item) => item.url),
    ["/uploads/cup-1.webp", "/uploads/cup-2.webp"],
  );
});

test("仅有默认封面且符合样板规则时：展示已核对样板与来源说明，并保留全部角色字段", () => {
  const res = buildProductGallery(
    {
      id: 6,
      spuCode: "LM-SPU-06",
      title: "晨光调光台灯",
      coverUrl: "/images/products/spu-06.svg",
      gallery: [],
    },
    catalog,
    resolveTestUrl,
    "米白",
  );
  assert.equal(res.mode, "catalog");
  assert.equal(res.galleryImages.length, 2);
  assert.equal(res.viewerFrames.length, 3);
  assert.deepEqual(res.galleryImages[0].colors, ["米白"]);
  assert.equal(res.galleryImages[0].colorVerified, false);
  assert.ok(res.viewerFrames.every((frame) => frame.notice !== null));
});

test("编码不合规则或封面错配时：不借用专属样板，也不借用四宫格拼图", () => {
  const badCode = buildProductGallery(
    {
      id: 6,
      spuCode: "QA-CUSTOM",
      title: "自定义商品",
      coverUrl: "/images/products/spu-06.svg",
      gallery: null,
    },
    catalog,
    resolveTestUrl,
  );
  assert.equal(badCode.mode, "standard");
  assert.equal(productPhotoSource({ spuCode: "QA-CUSTOM", coverUrl: "/images/products/spu-06.svg" }).kind, "cover");

  const mismatch = buildProductGallery(
    {
      id: 6,
      spuCode: "LM-SPU-06",
      title: "晨光调光台灯",
      coverUrl: "/images/products/spu-11.svg",
      gallery: null,
    },
    catalog,
    resolveTestUrl,
  );
  assert.equal(mismatch.mode, "standard");
  assert.equal(productPhotoSource({ spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-11.svg" }).kind, "cover");
});

/* ── 2. 多图配色定位与说明去重 ────────────────────────────────────── */

test("多张核实主图或配色示意主图时，按最后一次选中的颜色切帧，缺色时回退首张", () => {
  const verifiedMulti = [
    { role: "hero", colors: ["岩灰"], colorVerified: true },
    { role: "hero", colors: ["墨黑"], colorVerified: true },
    { role: "scene", colors: null, colorVerified: false },
  ];
  assert.equal(frameIndexForSpec(verifiedMulti, "岩灰"), 0);
  assert.equal(frameIndexForSpec(verifiedMulti, "墨黑"), 1);
  assert.equal(frameIndexForSpec(verifiedMulti, "米白"), 0);

  const aiMulti = [
    { role: "hero", origin: "ai-sample", colors: ["岩灰"], colorVerified: false },
    { role: "hero", origin: "ai-sample", colors: ["米白"], colorVerified: false },
    { role: "scene", origin: "ai-sample", colors: null, colorVerified: false },
  ];
  assert.equal(frameIndexForSpec(aiMulti, "米白"), 1);
  assert.equal(frameIndexForSpec(aiMulti, "墨黑"), 0);
});

test("图旁徽标与正文不再重复同一标签", () => {
  const frames = mediaFrames(catalog, {
    spuCode: "LM-SPU-06",
    coverUrl: "/images/products/spu-06.svg",
  });
  const ivory = frameNotice(frameByRole(frames, "hero"), "米白");
  assert.equal(ivory.badge, "AI 配色示意");
  assert.ok(!ivory.text.includes("AI 配色示意"));
  assert.match(ivory.text, /已选米白/);

  const generic = frameNotice(frameByRole(frames, "hero"), "墨黑");
  assert.equal(generic.badge, "通用示意图");
  assert.ok(!generic.text.includes("通用示意图"));
  assert.match(generic.text, /已选墨黑/);
});

test("台灯规格与图库、大图查看器同步，切换颜色不混入其他主图", () => {
  const product = { spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-06.svg" };
  for (const [spec, suffix] of [["米白", "hero"], ["岩灰", "gray"], ["墨黑", "black"]]) {
    const { galleryImages, viewerFrames } = buildProductGallery(product, catalog, resolveTestUrl, spec);
    for (const frames of [galleryImages, viewerFrames]) {
      assert.equal(frames.filter((frame) => frame.role === "hero").length, 1);
      assert.equal(frames[0].url, "/assets/products/lm-spu-06-" + suffix + ".webp");
      assert.equal(frames[0].notice.badge, "AI 配色示意");
      assert.equal(frames[0].colorVerified, false);
      assert.deepEqual(frames[0].colors, [spec]);
    }
  }
});

test("白釉杯独立近摄与托盘玄关场景不再借用主图裁切", () => {
  for (const [code, role, size] of [["11", "detail", [1536, 1024]], ["07", "scene", [1448, 1086]]]) {
    const product = { spuCode: "LM-SPU-" + code, coverUrl: "/images/products/spu-" + code + ".svg" };
    const frame = frameByRole(mediaFrames(catalog, product), role);
    assert.equal(frame.origin, "ai-sample");
    assert.equal(frame.crop, undefined);
    assert.equal(frame.colors, null);
    assert.deepEqual(frame.size, size);
  }
});

/* ── 3. 第五轮新增独立近摄尺寸验证 ───────────────────────────────── */

test("第五轮新生成的台灯与托盘独立近摄为高分辨率 3:2 画面", () => {
  const lampDetail = frameByRole(
    mediaFrames(catalog, { spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-06.svg" }),
    "detail",
  );
  const trayDetail = frameByRole(
    mediaFrames(catalog, { spuCode: "LM-SPU-07", coverUrl: "/images/products/spu-07.svg" }),
    "detail",
  );
  assert.deepEqual(lampDetail?.size, [1248, 832]);
  assert.deepEqual(trayDetail?.size, [1248, 832]);
});
