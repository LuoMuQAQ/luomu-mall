import { useEffect, useState } from "react";
import { ProductImage } from "../pages/store/StoreUI";
import { productPhotoSource } from "../lib/productPhotoSource";
import type { ProductPhotoInput } from "../lib/productPhotoSource";
import { selectedHero, frameNotice, mediaFrames } from "../lib/productMediaSource";
import type { FrameNotice, MediaFrame } from "../lib/productMediaSource";
import { frameUrl, mediaCatalog } from "../assets/products/media";
import daily from "../assets/home/daily.webp";
import objects from "../assets/home/objects.webp";
import office from "../assets/home/office.webp";
import reading from "../assets/home/reading.webp";

/**
 * 样板棚拍图的图片资源，次序与 `lib/productPhotoSource.ts` 的 `sampleSheets` 一致：
 * 每张拼图含四个商品方图，按左上、右上、左下、右下阅读。
 */
const sheetImages = [daily, objects, office, reading];

export type ProductPhotoBranch = "single" | "sheet" | "cover";

/**
 * 商品图来源的唯一入口，三个层次依次回退：
 *   1. 商品专属素材（`assets/products/catalog.json`，按编码与默认封面双重校验）；
 *   2. 四格样板拼图对应的方图；
 *   3. 商家真实上传的封面，缺图时安静落到图标占位。
 * 任一层的资源加载失败都只回退一次，不会反复请求，也不会留着上一张图。
 */
function productMediaHero(product: ProductPhotoInput, selected?: string | null): MediaFrame | undefined {
  // 购物袋与报价只返回封面、规格。仅在默认路径白名单内使用清单中明确绑定的配色。
  if (selected && !product.spuCode?.trim()) {
    const source = productPhotoSource(product);
    if (source.kind !== "sample") return;
    const frames = mediaFrames(mediaCatalog, { ...product, spuCode: `LM-SPU-${source.code}` });
    const hero = selectedHero(frames, selected);
    return hero?.colors?.includes(selected.trim()) ? hero : undefined;
  }
  return selectedHero(mediaFrames(mediaCatalog, product), selected);
}

/**
 * 主图说明：专属素材按清单给出「AI 配色示意 / 通用示意图 / 商品实拍」，
 * 样板拼图沿用第二轮的「商品示意图，已选…」；真实上传图不需要额外说明。
 */
export function productPhotoNotice(
  product: ProductPhotoInput,
  selected?: string | null,
  branch?: ProductPhotoBranch,
): FrameNotice | null {
  if (branch === "cover") return null;
  if (branch !== "sheet") {
    const hero = productMediaHero(product, selected);
    if (hero) return frameNotice(hero, selected);
  }
  const text = samplePhotoNotice(product, selected);
  return text ? { badge: "商品示意图", text, tone: "info" } : null;
}

/**
 * 样板棚拍图只说明大致款式，颜色与规格不一定与所选一致，因此必须标明是示意图。
 * 返回 null 表示当前显示的是真实上传图，不需要额外说明。
 */
export function samplePhotoNotice(product: ProductPhotoInput, selected?: string | null): string | null {
  if (productPhotoSource(product).kind !== "sample") return null;
  const spec = selected?.trim();
  return spec
    ? `已选${spec}；实际颜色与细节以收到的商品为准。`
    : "实际颜色与细节以收到的商品为准。";
}

/**
 * 统一商品图：真实上传优先，缺图时安静回退到图标占位。
 * `label` 用于后台标出图片来源，让运营者分得清样板图与上传图。
 * `alt` 只给需要被读屏描述的主图使用，列表与缩略图保持装饰性空值。
 */
export function ProductPhoto({
  product,
  selected,
  eager = false,
  className = "",
  label = false,
  alt = "",
  skipHero = false,
  onBranchChange,
}: {
  product: ProductPhotoInput;
  selected?: string;
  eager?: boolean;
  className?: string;
  label?: boolean;
  alt?: string;
  /** 外层图库已经失败过专属主图时传入 true，直接切到拼图/封面回退，避免递归再请求一次。 */
  skipHero?: boolean;
  onBranchChange?: (branch: ProductPhotoBranch) => void;
}) {
  const source = productPhotoSource(product);
  const hero = skipHero ? undefined : productMediaHero(product, selected);
  const heroUrl = hero ? frameUrl(hero) : undefined;
  const sheet = source.kind === "sample" ? sheetImages[source.sheet] : null;
  const view = source.kind === "sample" ? source.view : 0;

  // 把失败状态绑定到当前商品编码、封面和资源 URL；切换条目或更新封面后不残留上一件的失败记录。
  const productKey = `${product.spuCode ?? ""}|${product.coverUrl ?? ""}|${heroUrl ?? ""}|${sheet ?? ""}|${skipHero ? "1" : "0"}`;
  const [failedHeroKey, setFailedHeroKey] = useState<string>();
  const [failedSheetKey, setFailedSheetKey] = useState<string>();

  const heroActive = Boolean(heroUrl && failedHeroKey !== `${productKey}::${heroUrl}`);
  const sheetActive = Boolean(!heroActive && sheet && failedSheetKey !== `${productKey}::${sheet}`);
  const branch: ProductPhotoBranch = heroActive ? "single" : sheetActive ? "sheet" : "cover";

  useEffect(() => {
    onBranchChange?.(branch);
  }, [branch, onBranchChange]);

  const extraClass = className ? ` ${className}` : "";

  if (heroActive && heroUrl) {
    return (
      <span className={`studio-photo studio-photo--single${extraClass}`} data-photo-kind="single">
        <img
          key={heroUrl}
          src={heroUrl}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailedHeroKey(`${productKey}::${heroUrl}`)}
        />
        {label && <em className="studio-photo-label">样板图</em>}
      </span>
    );
  }
  if (sheetActive && sheet) {
    const sheetAlt = alt ? alt.replace(/，(AI 配色示意|通用示意图|商品实拍|商品示意图).*$/, "，商品示意图") : "";
    return (
      <span className={`studio-photo studio-photo--sheet${extraClass}`} data-photo-kind="sheet">
        <img
          key={`${sheet}#${view}`}
          src={sheet}
          alt={sheetAlt}
          className={`view-${view}`}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailedSheetKey(`${productKey}::${sheet}`)}
        />
        {label && <em className="studio-photo-label">样板图</em>}
      </span>
    );
  }
  const coverAlt = alt ? alt.replace(/，(AI 配色示意|通用示意图|商品实拍|商品示意图).*$/, "") : "";
  // 样板资源本身加载失败时退回真实封面路径；封面也缺图则落到安静的图标占位。
  return <ProductImage src={product.coverUrl} alt={coverAlt} eager={eager} className={className} />;
}
