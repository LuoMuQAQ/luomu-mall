import assert from "node:assert/strict";
import test from "node:test";
import {
  productPhotoSource,
  defaultCoverPattern,
  spuPattern,
} from "../../client/src/lib/productPhotoSource.ts";
import {
  hasQuickPick,
  resolveQuickPick,
  readQuickPick,
  withQuickPick,
  withoutQuickPick,
  withoutQuickPickHref,
} from "../../client/src/lib/pickRedirect.ts";

/* ── 商品图来源边界（第二轮 P0-2） ───────────────────────────── */

test("编码与默认封面同时吻合时才用样板图", () => {
  assert.deepEqual(productPhotoSource({ spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-06.svg" }), {
    kind: "sample",
    code: "06",
    sheet: 0,
    view: 3,
  });
  assert.deepEqual(productPhotoSource({ spuCode: " LM-SPU-11 ", coverUrl: "/images/products/spu-11.svg" }), {
    kind: "sample",
    code: "11",
    sheet: 0,
    view: 0,
  });
});

test("传入了不合规则的编码时，即使封面像默认图也不借用样板图", () => {
  for (const spuCode of ["QA5-d5cef1-P-岩灰", "lm-spu-06", "LM-SPU-6", "LM-SPU-061", "SKU-06"]) {
    assert.deepEqual(
      productPhotoSource({ spuCode, coverUrl: "/images/products/spu-06.svg" }),
      { kind: "cover", src: "/images/products/spu-06.svg" },
      `编码 ${spuCode} 不应套用样板图`,
    );
  }
});

test("只有完全缺少编码时才用默认封面路径白名单", () => {
  assert.deepEqual(productPhotoSource({ spuCode: null, coverUrl: "/images/products/spu-06.svg" }), {
    kind: "sample",
    code: "06",
    sheet: 0,
    view: 3,
  });
  assert.deepEqual(productPhotoSource({ coverUrl: "/images/products/spu-06.svg" }), {
    kind: "sample",
    code: "06",
    sheet: 0,
    view: 3,
  });
  // 空字符串同样视为缺少编码
  assert.deepEqual(productPhotoSource({ spuCode: "   ", coverUrl: "/images/products/spu-06.svg" }), {
    kind: "sample",
    code: "06",
    sheet: 0,
    view: 3,
  });
});

test("上传主图、错配封面与未知编号都不套样板图", () => {
  assert.deepEqual(productPhotoSource({ spuCode: "LM-SPU-06", coverUrl: "/uploads/main-6.webp" }), {
    kind: "cover",
    src: "/uploads/main-6.webp",
  });
  assert.deepEqual(productPhotoSource({ spuCode: "LM-SPU-06", coverUrl: "/images/products/spu-11.svg" }), {
    kind: "cover",
    src: "/images/products/spu-11.svg",
  });
  // 有编码但没有任何封面：不猜图，交给占位组件
  assert.deepEqual(productPhotoSource({ spuCode: "LM-SPU-06", coverUrl: null }), {
    kind: "cover",
    src: null,
  });
  // 编号不在样板拼图里：仍然使用真实封面
  assert.deepEqual(productPhotoSource({ spuCode: "LM-SPU-99", coverUrl: "/images/products/spu-99.svg" }), {
    kind: "cover",
    src: "/images/products/spu-99.svg",
  });
  // 非默认形态的封面路径即使像默认图也不反推编号
  assert.deepEqual(productPhotoSource({ coverUrl: "/images/products/spu-06.svg?v=2" }), {
    kind: "cover",
    src: "/images/products/spu-06.svg?v=2",
  });
});

test("默认封面与编码的匹配是精确路径，不做包含式判断", () => {
  assert.equal(defaultCoverPattern.test("/images/products/spu-06.svg"), true);
  assert.equal(defaultCoverPattern.test("/images/products/spu-06.svg.png"), false);
  assert.equal(defaultCoverPattern.test("/uploads/images/products/spu-06.svg"), false);
  assert.equal(spuPattern.test("LM-SPU-06"), true);
  assert.equal(spuPattern.test("LM-SPU-06-A"), false);
});

/* ── 快捷选购登录回跳（第二轮 P0-1） ─────────────────────────── */

test("只带 pick 时按可选参数读回", () => {
  assert.deepEqual(readQuickPick(new URLSearchParams("pick=6&sku=17&qty=2")), {
    id: 6,
    skuId: 17,
    quantity: 2,
    restored: true,
  });
  assert.deepEqual(readQuickPick(new URLSearchParams("pick=6")), {
    id: 6,
    skuId: undefined,
    quantity: undefined,
    restored: true,
  });
});

test("pick 缺失或非法时不当成快捷选购", () => {
  for (const search of ["", "sku=17&qty=2", "pick=abc", "pick=-1", "pick=0", "pick=1.5"]) {
    assert.equal(readQuickPick(new URLSearchParams(search)), null, `参数 ${search || "(空)"} 不应恢复弹窗`);
  }
});

test("非法 sku 或超范围数量留空并标记为损坏参数", () => {
  assert.deepEqual(readQuickPick(new URLSearchParams("pick=6&sku=-1&qty=1000")), {
    id: 6,
    skuId: undefined,
    quantity: undefined,
    restored: true,
    skuInvalid: true,
    quantityInvalid: true,
  });
  assert.deepEqual(readQuickPick(new URLSearchParams("pick=6&sku=&qty=")), {
    id: 6,
    skuId: undefined,
    quantity: undefined,
    restored: true,
    skuInvalid: true,
    quantityInvalid: true,
  });
});

/* ── 共享恢复判定：弹窗与详情页的唯一结论来源 ───────────────── */

const SKUS = [
  { id: 17, stock: 5, specSummary: "米白" },
  { id: 16, stock: 4, specSummary: "岩灰" },
  { id: 18, stock: 0, specSummary: "墨黑" },
];
const PRODUCT = { id: 6, skus: SKUS };

test("规格与数量有效时恢复成功，只提示确认", () => {
  const result = resolveQuickPick(
    { id: 6, skuId: 17, quantity: 2, restored: true },
    PRODUCT,
  );
  assert.equal(result.status, "restored");
  assert.equal(result.skuId, 17);
  assert.equal(result.quantity, 2);
  assert.equal(result.needsQuantityConfirm, false);
  assert.match(result.notice, /已恢复登录前的选择/);
});

test("原规格售罄时不回退到第一件有货的规格", () => {
  const result = resolveQuickPick(
    { id: 6, skuId: 18, quantity: 2, restored: true },
    PRODUCT,
  );
  assert.equal(result.status, "reselect");
  assert.equal(result.skuId, undefined, "不能把选择换成岩灰");
  assert.equal(result.quantity, 1);
  assert.match(result.notice, /墨黑/);
  assert.match(result.notice, /售罄/);
});

test("不存在的规格与其它商品的规格都要求重选", () => {
  for (const skuId of [999, 31, 0, -1]) {
    const result = resolveQuickPick({ id: 6, skuId, quantity: 1, restored: true }, PRODUCT);
    assert.equal(result.status, "reselect", `sku ${skuId}`);
    assert.equal(result.skuId, undefined);
    assert.doesNotMatch(result.notice, /已恢复登录前的选择/);
  }
});

test("商品归属不一致时不把选择套到当前页", () => {
  const result = resolveQuickPick(
    { id: 11, skuId: 17, quantity: 1, restored: true },
    PRODUCT,
    { pageProductId: 6 },
  );
  assert.equal(result.status, "reselect");
  assert.equal(result.skuId, undefined);
  assert.match(result.notice, /不一致/);
});

test("显式非法的数量与超范围数量都要求确认，不冒充已恢复", () => {
  for (const [quantity, quantityInvalid] of [
    [undefined, true],
    [-1, true],
    [0, true],
    [1.5, true],
    [1000, true],
  ]) {
    const result = resolveQuickPick(
      { id: 6, skuId: 17, quantity, quantityInvalid, restored: true },
      PRODUCT,
    );
    assert.equal(result.status, "quantity", `qty ${quantity}`);
    assert.equal(result.skuId, 17);
    assert.equal(result.quantity, 1);
    assert.equal(result.needsQuantityConfirm, true);
    assert.doesNotMatch(result.notice, /已恢复登录前的选择/);
  }
});

test("库存减少时保留原规格并展示调整后的数量", () => {
  const result = resolveQuickPick(
    { id: 6, skuId: 17, quantity: 8, restored: true },
    { id: 6, skus: [{ ...SKUS[0], stock: 3 }, SKUS[1], SKUS[2]] },
  );
  assert.equal(result.status, "quantity");
  assert.equal(result.skuId, 17);
  assert.equal(result.quantity, 3);
  assert.equal(result.needsQuantityConfirm, true);
  assert.match(result.notice, /库存已减少为 3 件/);
});

test("全部规格售罄时只给出暂时售罄，不提供改选任务", () => {
  const result = resolveQuickPick(
    { id: 6, skuId: 17, quantity: 2, restored: true },
    { id: 6, skus: SKUS.map((sku) => ({ ...sku, stock: 0 })) },
  );
  assert.equal(result.status, "soldout");
  assert.equal(result.skuId, undefined);
  assert.match(result.notice, /暂时售罄/);
  assert.doesNotMatch(result.notice, /改选/);
});

test("只带商品时按普通打开预选第一件有货的规格，不虚报恢复", () => {
  const result = resolveQuickPick({ id: 6, restored: true }, PRODUCT);
  assert.equal(result.status, "normal");
  assert.equal(result.skuId, 17);
  assert.equal(result.quantity, 1);
  assert.equal(result.notice, "");
});

test("缺少规格却带数量时不把数量套到任意颜色", () => {
  const result = resolveQuickPick({ id: 6, quantity: 2, restored: true }, PRODUCT);
  assert.equal(result.status, "reselect");
  assert.equal(result.skuId, undefined);
  assert.match(result.notice, /缺少规格/);
});

test("有有效规格但缺少数量时按 1 件恢复并说明", () => {
  const result = resolveQuickPick({ id: 6, skuId: 17, restored: true }, PRODUCT);
  assert.equal(result.status, "restored");
  assert.equal(result.skuId, 17);
  assert.equal(result.quantity, 1);
  assert.match(result.notice, /数量按 1 件显示/);
});

test("清理选购参数时保留重复业务参数与锚点", () => {
  const href = withoutQuickPickHref({
    pathname: "/products",
    search:
      "?topic=desk&ref=a&ref=b&pick=6&sku=17&qty=2&keyword=%E5%8F%B0%E7%81%AF&sort=price_asc&page=2",
    hash: "#cat-topic-title",
  });
  const url = new URL(href, "https://store.invalid");
  assert.equal(url.pathname, "/products");
  assert.deepEqual(url.searchParams.getAll("ref"), ["a", "b"]);
  assert.equal(url.searchParams.get("topic"), "desk");
  assert.equal(url.searchParams.get("keyword"), "台灯");
  assert.equal(url.searchParams.get("sort"), "price_asc");
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(url.hash, "#cat-topic-title");
  assert.equal(url.searchParams.has("pick"), false);
  assert.equal(url.searchParams.has("sku"), false);
  assert.equal(url.searchParams.has("qty"), false);
});

test("回跳地址保留来源、筛选与锚点，只替换快捷选购参数", () => {
  const href = "/products?topic=desk&sort=price_asc&keyword=%E5%8F%B0%E7%81%AF#top";
  const redirect = withQuickPick(href, { id: 6, skuId: 17, quantity: 2 });
  const url = new URL(redirect, "https://store.invalid");
  assert.equal(url.pathname, "/products");
  assert.equal(url.hash, "#top");
  assert.equal(url.searchParams.get("topic"), "desk");
  assert.equal(url.searchParams.get("sort"), "price_asc");
  assert.equal(url.searchParams.get("keyword"), "台灯");
  assert.equal(url.searchParams.get("pick"), "6");
  assert.equal(url.searchParams.get("sku"), "17");
  assert.equal(url.searchParams.get("qty"), "2");
});

test("重复的快捷选购参数会被替换成一份，关键词只编码一次", () => {
  const redirect = withQuickPick("/products?pick=1&pick=2&sku=3&qty=9&keyword=%E6%9D%AF", {
    id: 6,
    skuId: 17,
    quantity: 2,
  });
  assert.equal((redirect.match(/pick=/g) ?? []).length, 1, redirect);
  assert.equal((redirect.match(/sku=/g) ?? []).length, 1, redirect);
  assert.equal((redirect.match(/qty=/g) ?? []).length, 1, redirect);
  assert.equal((redirect.match(/keyword=/g) ?? []).length, 1, redirect);
  assert.match(redirect, /keyword=%E6%9D%AF/);
  assert.equal(new URL(redirect, "https://store.invalid").searchParams.get("keyword"), "杯");
});

test("站外地址不参与拼接，避免引入外站跳转", () => {
  const external = "https://evil.example/products?pick=6";
  assert.equal(withQuickPick(external, { id: 1, skuId: 2, quantity: 3 }), external.replace("pick=6", "pick=6"));
  assert.equal(withQuickPick("//evil.example/x", { id: 1, skuId: 2, quantity: 3 }), "//evil.example/x");
  // 相对路径仍按当前站内地址处理
  assert.equal(
    withQuickPick("/products?topic=desk", { id: 1, skuId: 2, quantity: 3 }),
    "/products?topic=desk&pick=1&sku=2&qty=3",
  );
});

test("关闭弹窗只移除快捷选购参数", () => {
  const params = new URLSearchParams("topic=desk&sort=price_asc&pick=6&sku=17&qty=2&page=2");
  const next = withoutQuickPick(params);
  assert.equal(next.get("topic"), "desk");
  assert.equal(next.get("sort"), "price_asc");
  assert.equal(next.get("page"), "2");
  assert.equal(next.has("pick"), false);
  assert.equal(next.has("sku"), false);
  assert.equal(next.has("qty"), false);
  // 原参数对象不被修改
  assert.equal(params.get("pick"), "6");
  assert.equal(hasQuickPick(next), false);
  assert.equal(hasQuickPick(params), true);
});
