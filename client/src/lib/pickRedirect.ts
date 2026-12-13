/**
 * 快捷选购的登录回跳参数。
 *
 * 回跳地址只负责携带「哪件商品、哪个规格、几件」，页面上原有的专题、关键词、
 * 分类、价格、排序、分页与锚点必须原样留在原地址里，不能在这一步被替换掉。
 * 这里的函数只处理站内路径字符串，不做任何跳转判断；跳转仍走 `safeRedirect`。
 */

/** 快捷选购专用的查询参数，关闭弹窗时只移除这三个。 */
export const quickPickKeys = ["pick", "sku", "qty"] as const;

export interface QuickPick {
  id: number;
  skuId?: number;
  quantity?: number;
  /** true 表示这次选择来自地址（登录回跳、刷新、前进后退），需要先复核再确认。 */
  restored?: boolean;
  /** 地址里显式带了 `sku`，但不是正整数。 */
  skuInvalid?: boolean;
  /** 地址里显式带了 `qty`，但不是 1–999 的整数。 */
  quantityInvalid?: boolean;
}

const redirectOrigin = "https://store.invalid";

function positiveInteger(raw: string | null, max?: number): number | undefined {
  if (raw === null || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) return undefined;
  if (max !== undefined && value > max) return undefined;
  return value;
}

/**
 * 从地址参数读回快捷选购。
 * `pick` 不合法就当没带；`sku` 与 `qty` 显式损坏时标记出来，
 * 由共享判定区分「普通打开」「数量需确认」与「必须重选」，不冒充已恢复。
 */
export function readQuickPick(params: URLSearchParams): QuickPick | null {
  const id = positiveInteger(params.get("pick"));
  if (id === undefined) return null;
  const skuId = positiveInteger(params.get("sku"));
  const quantity = positiveInteger(params.get("qty"), 999);
  return {
    id,
    skuId,
    quantity,
    restored: true,
    ...(params.has("sku") && skuId === undefined ? { skuInvalid: true } : {}),
    ...(params.has("qty") && quantity === undefined ? { quantityInvalid: true } : {}),
  };
}

export function hasQuickPick(params: URLSearchParams): boolean {
  return quickPickKeys.some((key) => params.has(key));
}

function parse(href: string): URL | null {
  try {
    const url = new URL(href, redirectOrigin);
    if (url.origin !== redirectOrigin) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * 在当前地址上只添加或替换 `pick` / `sku` / `qty`。
 * 路径、其它查询参数与锚点原样保留，参数只编码一次；站外地址一律拒绝。
 */
export function withQuickPick(
  href: string,
  pick: { id: number; skuId: number; quantity: number },
): string {
  const url = parse(href);
  if (!url) return href;
  // URLSearchParams#set 会替换同名参数的全部旧值，避免出现重复的 pick=…
  url.searchParams.set("pick", String(pick.id));
  url.searchParams.set("sku", String(pick.skuId));
  url.searchParams.set("qty", String(pick.quantity));
  return url.pathname + url.search + url.hash;
}

/** 关闭弹窗时只去掉快捷选购参数，其余筛选与锚点保持不动。 */
export function withoutQuickPick(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of quickPickKeys) next.delete(key);
  return next;
}

/**
 * 清理选购参数后的站内地址。`setSearchParams` 只写查询串会丢掉 hash，
 * 这里显式带上路径、重复的业务参数与有效锚点，供 replace 导航使用。
 */
export function withoutQuickPickHref(url: {
  pathname: string;
  search: string;
  hash: string;
}): string {
  const search = withoutQuickPick(new URLSearchParams(url.search)).toString();
  return url.pathname + (search ? `?${search}` : "") + url.hash;
}

export interface QuickPickSku {
  id: number;
  stock: number;
  specSummary: string;
}

export interface QuickPickProduct {
  id: number;
  skus: readonly QuickPickSku[];
}

/**
 * 一次地址恢复的结论。弹窗和详情页都只负责展示与交互，不再各自维护一套判定。
 *
 * - normal：没有显式规格（例如只带 `pick`），按普通打开处理；
 * - restored：规格、数量与库存都有效，一次明确点击即可加入；
 * - quantity：规格有效但数量损坏或超过库存，保留规格并要求顾客确认数量；
 * - reselect：显式规格失效、属于其它商品或参数损坏，必须先主动选规格；
 * - soldout：全部规格售罄，只展示「暂时售罄」，不给无法完成的改选任务。
 */
export type QuickPickStatus = "normal" | "restored" | "quantity" | "reselect" | "soldout";

export interface QuickPickResolution {
  status: QuickPickStatus;
  /** 选中的规格；`undefined` 表示顾客必须先主动选择，界面不得预选兜底项。 */
  skuId?: number;
  /** 界面展示与实际提交都应使用的数量。 */
  quantity: number;
  /** 面向顾客的说明；普通打开时为空字符串。 */
  notice: string;
  /** true 表示必须由顾客确认数量（改数量或点确认按钮），才能发出写请求。 */
  needsQuantityConfirm: boolean;
}

export interface ResolveQuickPickOptions {
  /** 详情页传入当前商品 ID；与 `pick` 不一致时不把选择套用到页面上。 */
  pageProductId?: number;
}

const soldOutNotice = "该商品暂时售罄，暂时无法加入购物袋。";

/**
 * 用商品当前数据复核地址里的选择。商品归属、规格存在性、库存与 1–999 的件数
 * 全部在这里判定；界面只消费结论，避免弹窗与详情页出现相反行为。
 */
export function resolveQuickPick(
  pick: QuickPick,
  product: QuickPickProduct,
  options: ResolveQuickPickOptions = {},
): QuickPickResolution {
  const firstAvailable = product.skus.find((sku) => sku.stock > 0);
  if (!firstAvailable) {
    return { status: "soldout", quantity: 1, notice: soldOutNotice, needsQuantityConfirm: false };
  }
  if (options.pageProductId !== undefined && pick.id !== options.pageProductId) {
    return {
      status: "reselect",
      quantity: 1,
      notice: "登录前选择的商品与当前页面不一致，请重新选择规格。",
      needsQuantityConfirm: false,
    };
  }
  if (pick.skuInvalid) {
    return {
      status: "reselect",
      quantity: 1,
      notice: "地址里的规格参数无效，请重新选择规格后再加入购物袋。",
      needsQuantityConfirm: false,
    };
  }

  if (pick.skuId !== undefined) {
    const requested = product.skus.find((sku) => sku.id === pick.skuId);
    if (!requested) {
      return {
        status: "reselect",
        quantity: 1,
        notice: "登录前选择的规格已不可用，请重新选择规格后再加入购物袋。",
        needsQuantityConfirm: false,
      };
    }
    if (requested.stock <= 0) {
      return {
        status: "reselect",
        quantity: 1,
        notice: `登录前选择的「${requested.specSummary}」已售罄，请改选其它规格。`,
        needsQuantityConfirm: false,
      };
    }
    if (pick.quantityInvalid) {
      return {
        status: "quantity",
        skuId: requested.id,
        quantity: 1,
        notice: "登录前记录的数量无效（应为 1–999 的整数），请确认数量后再加入购物袋。",
        needsQuantityConfirm: true,
      };
    }
    const wanted = pick.quantity ?? 1;
    if (wanted > requested.stock) {
      return {
        status: "quantity",
        skuId: requested.id,
        quantity: requested.stock,
        notice: `库存已减少为 ${requested.stock} 件，数量调整为 ${requested.stock} 件，请确认后加入购物袋。`,
        needsQuantityConfirm: true,
      };
    }
    return {
      status: "restored",
      skuId: requested.id,
      quantity: wanted,
      notice:
        pick.quantity === undefined
          ? `已恢复登录前的规格：${requested.specSummary}；数量按 1 件显示，确认后点「加入购物袋」。`
          : `已恢复登录前的选择：${requested.specSummary} × ${wanted}。确认后点「加入购物袋」。`,
      needsQuantityConfirm: false,
    };
  }

  // 没有有效规格时：只有「只带 pick」保留普通打开；带数量或损坏参数都不能套到任意颜色。
  if (pick.quantityInvalid) {
    return {
      status: "normal",
      skuId: firstAvailable.id,
      quantity: 1,
      notice: "地址里的数量参数无效，已按 1 件显示，请确认规格。",
      needsQuantityConfirm: false,
    };
  }
  if (pick.quantity !== undefined) {
    return {
      status: "reselect",
      quantity: 1,
      notice: "链接里缺少规格信息，请重新选择规格后再加入购物袋。",
      needsQuantityConfirm: false,
    };
  }
  return {
    status: "normal",
    skuId: firstAvailable.id,
    quantity: 1,
    notice: "",
    needsQuantityConfirm: false,
  };
}
