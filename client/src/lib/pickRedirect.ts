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
 * `pick` 不合法就当没带；`sku` 与 `qty` 不合法则留空，由弹窗按当前库存重新确认。
 */
export function readQuickPick(params: URLSearchParams): QuickPick | null {
  const id = positiveInteger(params.get("pick"));
  if (id === undefined) return null;
  return {
    id,
    skuId: positiveInteger(params.get("sku")),
    quantity: positiveInteger(params.get("qty"), 999),
    restored: true,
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
