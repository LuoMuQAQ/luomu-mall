/**
 * 商品图来源判定（纯函数，不依赖任何资源导入）。
 *
 * `components/ProductPhoto.tsx` 负责把编号换成样板拼图，这里只回答「该不该用样板图」。
 * 规则见 client/DESIGN.md 第六节：
 *   1. 真实上传主图、相册、订单快照、评价晒图优先；
 *   2. 只有编码与其默认封面 `/images/products/spu-XX.svg` 同时吻合时才用样板图；
 *   3. 编码非空但不合规则时一律用封面，即使封面看起来像某件商品的默认图；
 *   4. 只有完全缺少编码时，才用精确路径白名单反推编号；
 *   5. 禁止按标题、数组下标或数据库自增 ID 推断图片。
 */

/** 后端约定的默认占位封面；只有这一个路径形态允许被样板图替换。 */
export const defaultCoverPattern = /^\/images\/products\/spu-(\d{2})\.svg$/;
export const spuPattern = /^LM-SPU-(\d{2})$/;

/**
 * 四张样板拼图各自包含的编号，按左上、右上、左下、右下阅读。
 * 这里只记编号，拼图资源由 `components/ProductPhoto.tsx` 按同一次序导入，
 * 保证纯函数可以在 Node 里直接测试。
 */
export const sampleSheets = [
  ["11", "08", "07", "06"],
  ["05", "01", "12", "09"],
  ["02", "03", "04", "10"],
  ["13", "14", "15", "16"],
] as const;

export interface ProductPhotoInput {
  spuCode?: string | null;
  coverUrl?: string | null;
}

export type ProductPhotoSource =
  | { kind: "sample"; code: string; sheet: number; view: number }
  | { kind: "cover"; src?: string | null };

export function productPhotoSource(product: ProductPhotoInput): ProductPhotoSource {
  const spuCode = product.spuCode?.trim() ?? "";
  const hasCode = spuCode.length > 0;
  const spuMatch = hasCode ? spuPattern.exec(spuCode) : null;
  // 编码非空但不合规则：不猜图，直接用封面。
  if (hasCode && !spuMatch) return { kind: "cover", src: product.coverUrl };

  const coverMatch = product.coverUrl ? defaultCoverPattern.exec(product.coverUrl) : null;
  const code = spuMatch?.[1] ?? (hasCode ? undefined : coverMatch?.[1]);
  if (!code) return { kind: "cover", src: product.coverUrl };
  // 有编码时封面必须正是该编码的默认图，否则说明商家换过图，用真实图。
  if (spuMatch && !coverMatch) return { kind: "cover", src: product.coverUrl };
  if (spuMatch && coverMatch && spuMatch[1] !== coverMatch[1]) {
    return { kind: "cover", src: product.coverUrl };
  }
  for (const [sheet, codes] of sampleSheets.entries()) {
    const view = (codes as readonly string[]).indexOf(code);
    if (view >= 0) return { kind: "sample", code, sheet, view };
  }
  // 编号不在任何样板拼图里：没有对应的样图可用，仍然显示真实封面。
  return { kind: "cover", src: product.coverUrl };
}
