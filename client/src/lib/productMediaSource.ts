/**
 * 商品素材清单的判定逻辑（纯函数，不导入图片资源，可在 Node 里直接单测）。
 *
 * 素材本身的登记在 `client/src/assets/products/catalog.json`，这里只回答四件事：
 *   1. 这件商品当前能不能用专属素材（与样板图同一把锁：编码 + 默认封面双重吻合）；
 *   2. 选中的规格有没有已核实的对应画面，没有时该怎么说明；
 *   3. 切换规格后应该先落在哪一帧；
 *   4. 每张图给顾客看的那句话是什么。
 *
 * 规则见 client/DESIGN.md 第六节：禁止按标题、数组下标或数据库自增 ID 推断图片，
 * 也不允许用 CSS 滤镜或简单变色冒充多色商品摄影。
 */
import { defaultCoverPattern, spuPattern } from "./productPhotoSource.ts";

export type MediaRole = "hero" | "detail" | "scene";
export type MediaOrigin = "uploaded" | "photo" | "ai-sample";

export interface MediaFrame {
  id: string;
  role: MediaRole;
  /** 资源键，由 `assets/products/media.ts` 解析成打包后的 URL。 */
  srcKey: string;
  origin: MediaOrigin;
  /** `null` 表示这张图不对应任何可选规格。 */
  colors?: string[] | null;
  /** 画面里实际是什么颜色（用于没有对应配色时的说明）。 */
  depicts?: string;
  /** 商家是否已核实这张图与 `colors` 的对应关系。 */
  colorVerified?: boolean;
  size?: [number, number];
  alt?: string;
  /** 顾客可见的一句说明（只描述看得见的外观，不含制作流程与未经核实的数据）。 */
  caption?: string;
  place?: string;
  sceneLine?: string;
  cropNote?: string;
}

export interface MediaProductEntry {
  spuCode: string;
  name?: string;
  frames: MediaFrame[];
  missingFrames?: { role: MediaRole; purpose: string; why: string; next: string }[];
  pendingChecks?: string[];
  dataNote?: string;
}

export interface MediaCatalog {
  products: MediaProductEntry[];
}

export interface MediaProductInput {
  spuCode?: string | null;
  coverUrl?: string | null;
}

/**
 * 素材清单是否适用于这件商品。判定与 `productPhotoSource` 完全一致：
 * 编码必须是 LM-SPU-XX，且封面仍是该编码的默认占位图；商家换过主图就退回真实封面。
 */
export function mediaApplies(product: MediaProductInput): boolean {
  const spuCode = product.spuCode?.trim() ?? "";
  const match = spuPattern.exec(spuCode);
  if (!match) return false;
  const cover = product.coverUrl ? defaultCoverPattern.exec(product.coverUrl) : null;
  return Boolean(cover && cover[1] === match[1]);
}

/** 取这件商品的素材条目；不适用时返回 undefined，调用方不得回退到别的商品。 */
export function mediaEntry(
  catalog: MediaCatalog,
  product: MediaProductInput,
): MediaProductEntry | undefined {
  if (!mediaApplies(product)) return undefined;
  const spuCode = product.spuCode?.trim();
  return catalog.products.find((entry) => entry.spuCode === spuCode);
}

const roleOrder: Record<MediaRole, number> = { hero: 0, detail: 1, scene: 2 };

/** 按「主图 → 局部 → 场景」排序的可浏览画面。 */
export function mediaFrames(catalog: MediaCatalog, product: MediaProductInput): MediaFrame[] {
  const entry = mediaEntry(catalog, product);
  if (!entry) return [];
  return [...entry.frames].sort((a, b) => roleOrder[a.role] - roleOrder[b.role]);
}

export function frameByRole(
  frames: readonly MediaFrame[],
  role: MediaRole,
): MediaFrame | undefined {
  return frames.find((frame) => frame.role === role);
}

/** 只描述「这一帧可能是哪个规格的主图」所需的最小形状，便于图库等视图复用。 */
export interface SpecBoundFrame {
  role: MediaRole;
  origin?: MediaOrigin;
  colors?: string[] | null;
  colorVerified?: boolean;
}

/**
 * 选中规格后应优先定位的画面：
 * 1. 优先命中商家已核实配色对应关系的主图（`colorVerified === true`）；
 * 2. 若商品配置了多张同机位配色主图（含明确绑定颜色的 AI 配色示意），也切到该规格对应的那一帧；
 * 3. 否则停在第一张主图上，避免单图时误导。
 */
export function frameIndexForSpec(
  frames: readonly SpecBoundFrame[],
  specSummary?: string | null,
): number {
  const spec = specSummary?.trim();
  if (!spec) return 0;
  const verifiedIndex = frames.findIndex(
    (frame) =>
      frame.role === "hero" &&
      frame.colorVerified === true &&
      (frame.colors ?? []).includes(spec),
  );
  if (verifiedIndex >= 0) return verifiedIndex;
  const heroFrames = frames.filter((frame) => frame.role === "hero");
  if (heroFrames.length > 1) {
    const sampleIndex = frames.findIndex(
      (frame) =>
        frame.role === "hero" &&
        frame.origin === "ai-sample" &&
        (frame.colors ?? []).includes(spec),
    );
    if (sampleIndex >= 0) return sampleIndex;
  }
  return 0;
}

export interface ProductGalleryProduct extends MediaProductInput {
  id?: number;
  title?: string;
  gallery?: readonly (string | null | undefined)[] | null;
}

/** 颜色由规格按钮选择。图库只保留当前主图，左右滑动不会切到别的配色。 */
export function selectedHero(frames: MediaFrame[], spec?: string | null) {
  const heroes = frames.filter((frame) => frame.role === "hero");
  return heroes[frameIndexForSpec(heroes, spec)];
}

export interface ResolvedGalleryItem {
  id: string;
  role: MediaRole;
  url: string;
  origin: MediaOrigin;
  alt: string;
  notice: FrameNotice | null;
  caption: string | null;
  colors: string[] | null;
  colorVerified: boolean;
}

export interface ResolvedProductGallery {
  mode: "uploaded" | "catalog" | "standard";
  galleryImages: ResolvedGalleryItem[];
  viewerFrames: ResolvedGalleryItem[];
  detailFrame?: MediaFrame;
  sceneFrame?: MediaFrame;
  hasMerchantUploads: boolean;
}

/**
 * 统一构造详情页的主图、缩略图、查看器与场景/局部画面：
 * - 商家上传的真实封面与相册永远优先；若保留默认 SVG 封面但有真实相册，首张相册优先且不把默认 SVG 塞进相册；
 * - 有商家上传时，撤掉不再匹配的 AI 演示局部与场景，避免实拍与 AI 样图混在一起；
 * - 仅在无上传图且符合编码+默认封面双重规则时采用 `catalog.json`；
 * - 商家上传图不按顺序推断颜色。
 */
export function buildProductGallery(
  product: ProductGalleryProduct,
  catalog: MediaCatalog,
  resolveUrl: (srcKey: string) => string | undefined,
  specSummary?: string | null,
): ResolvedProductGallery {
  const title = product.title?.trim() || "商品";
  const cover = product.coverUrl?.trim() || undefined;
  const isDefaultCover = Boolean(cover && defaultCoverPattern.test(cover));
  const hasRealCover = Boolean(cover && !isDefaultCover);

  const uploads: string[] = [];
  const seen = new Set<string>();
  for (const raw of product.gallery ?? []) {
    const url = raw?.trim();
    if (!url || defaultCoverPattern.test(url) || seen.has(url)) continue;
    seen.add(url);
    uploads.push(url);
  }

  if (hasRealCover || uploads.length > 0) {
    const ordered: string[] = [];
    if (hasRealCover && cover) ordered.push(cover);
    for (const url of uploads) {
      if (!ordered.includes(url)) ordered.push(url);
    }
    const items: ResolvedGalleryItem[] = ordered.map((url, idx) => ({
      id: `upload-${idx}-${url}`,
      role: idx === 0 ? "hero" : "scene",
      url,
      origin: "uploaded",
      alt: idx === 0 ? `${title} 商品图` : `${title} 商品图 ${idx + 1}`,
      notice: null,
      caption: null,
      colors: null,
      colorVerified: false,
    }));
    return {
      mode: "uploaded",
      galleryImages: items,
      viewerFrames: items,
      hasMerchantUploads: true,
    };
  }

  const frames = mediaFrames(catalog, product);
  if (frames.length > 0) {
    const spec = specSummary?.trim();
    const toItem = (frame: MediaFrame): ResolvedGalleryItem | null => {
      const url = resolveUrl(frame.srcKey);
      if (!url) return null;
      return {
        id: frame.id,
        role: frame.role,
        url,
        origin: frame.origin,
        alt:
          (frame.alt ?? `${title} 商品图`) +
          (frame.role === "hero" && spec ? `，已选${spec}` : ""),
        notice: frameNotice(frame, spec),
        caption: frame.role === "scene" ? frame.sceneLine ?? null : frame.caption ?? null,
        colors: frame.colors ?? null,
        colorVerified: Boolean(frame.colorVerified),
      };
    };

    const hero = selectedHero(frames, spec);
    const detailFrame = frameByRole(frames, "detail");
    const sceneFrame = frameByRole(frames, "scene");
    const galleryImages = [...(hero ? [hero] : []), ...(sceneFrame ? [sceneFrame] : [])]
      .map(toItem)
      .filter((item): item is ResolvedGalleryItem => Boolean(item));
    const viewerFrames = frames
      .filter((frame) => frame.role !== "hero" || frame === hero)
      .map(toItem)
      .filter((item): item is ResolvedGalleryItem => Boolean(item));

    if (galleryImages.length > 0 || viewerFrames.length > 0) {
      return {
        mode: "catalog",
        galleryImages,
        viewerFrames,
        detailFrame: detailFrame && resolveUrl(detailFrame.srcKey) ? detailFrame : undefined,
        sceneFrame: sceneFrame && resolveUrl(sceneFrame.srcKey) ? sceneFrame : undefined,
        hasMerchantUploads: false,
      };
    }
  }

  return {
    mode: "standard",
    galleryImages: [],
    viewerFrames: [],
    hasMerchantUploads: false,
  };
}

export interface FrameNotice {
  /** 图旁的小标签，例如「AI 配色示意」。 */
  badge: string;
  /** 给顾客看的完整说明，不含制作流程。 */
  text: string;
  /** warning 表示这张图不代表当前所选颜色。 */
  tone: "info" | "warning";
}

const tail = "实际颜色与细节以收到的商品为准。";

/**
 * 一张图片与当前所选规格的关系说明。
 * 返回 null 表示这是商家上传的真实图，不需要额外提示。
 */
export function frameNotice(frame: MediaFrame, specSummary?: string | null): FrameNotice | null {
  const spec = specSummary?.trim();
  // 商家上传的真实图不需要额外解释：它就是这件商品本身。
  if (frame.origin === "uploaded") return null;
  const isAi = frame.origin === "ai-sample";

  const depicted = frame.depicts?.trim();
  if (frame.role === "scene") {
    return {
      badge: "AI 场景示意图",
      text: "场景仅供搭配参考。",
      tone: "info",
    };
  }
  if (frame.role === "detail") {
    // 局部图不承担说明颜色的责任，只说清它与主图的关系，避免重复主图那套配色结论。
    return {
      badge: "AI 局部示意",
      text: "仅供查看造型细节。",
      tone: "info",
    };
  }

  const bound = frame.colors ?? [];
  const matches = Boolean(spec && bound.includes(spec));
  if (matches) {
    // 只有「不是 AI 样图 + 商家核实过配色」才允许说是实拍。
    if (!isAi && frame.colorVerified) {
      return { badge: "商品实拍", text: `${spec}配色。`, tone: "info" };
    }
    return {
      badge: "AI 配色示意",
      text: `已选${spec}。${tail}`,
      tone: "info",
    };
  }
  if (spec) {
    const shown = bound.length ? `图中为${bound.join(" / ")}配色` : depicted ? `图中为${depicted}` : "图为通用示意";
    return {
      badge: "通用示意图",
      text: `已选${spec}。${shown}，该颜色暂无实拍，${tail}`,
      tone: "warning",
    };
  }
  const shown = bound.length ? `图中为${bound.join(" / ")}配色` : depicted ? `图中为${depicted}` : "图为通用示意";
  return { badge: "通用示意图", text: `${shown}。${tail}`, tone: "info" };
}

/** 主图旁边的一句话；没有试用素材、或已经回退到真实封面时返回 null。 */
export function heroNotice(
  catalog: MediaCatalog,
  product: MediaProductInput,
  specSummary?: string | null,
): FrameNotice | null {
  const hero = selectedHero(mediaFrames(catalog, product), specSummary);
  return hero ? frameNotice(hero, specSummary) : null;
}

/** 商品还没有做出来的画面，用于维护页面与报告，不渲染到顾客界面。 */
export function missingFrames(
  catalog: MediaCatalog,
  product: MediaProductInput,
): { role: MediaRole; purpose: string; why: string; next: string }[] {
  return mediaEntry(catalog, product)?.missingFrames ?? [];
}
