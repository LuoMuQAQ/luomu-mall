import { useState } from "react";
import { ProductImage } from "../pages/store/StoreUI";
import { productPhotoSource } from "../lib/productPhotoSource";
import type { ProductPhotoInput } from "../lib/productPhotoSource";
import daily from "../assets/home/daily.webp";
import objects from "../assets/home/objects.webp";
import office from "../assets/home/office.webp";
import reading from "../assets/home/reading.webp";

/**
 * 样板棚拍图的图片资源，次序与 `lib/productPhotoSource.ts` 的 `sampleSheets` 一致：
 * 每张拼图含四个商品方图，按左上、右上、左下、右下阅读。
 */
const sheetImages = [daily, objects, office, reading];

/**
 * 样板棚拍图只说明大致款式，颜色与规格不一定与所选一致，因此必须标明是示意图。
 * 返回 null 表示当前显示的是真实上传图，不需要额外说明。
 */
export function samplePhotoNotice(product: ProductPhotoInput, selected?: string | null): string | null {
  if (productPhotoSource(product).kind !== "sample") return null;
  const spec = selected?.trim();
  return spec
    ? `商品示意图，已选${spec}；实际颜色与细节以收到的商品为准。`
    : "商品示意图；实际颜色与细节以收到的商品为准。";
}

/**
 * 统一商品图：真实上传优先，缺图时安静回退到图标占位。
 * `label` 用于后台标出图片来源，让运营者分得清样板图与上传图。
 * `alt` 只给需要被读屏描述的主图使用，列表与缩略图保持装饰性空值。
 */
export function ProductPhoto({
  product,
  eager = false,
  className = "",
  label = false,
  alt = "",
}: {
  product: ProductPhotoInput;
  eager?: boolean;
  className?: string;
  label?: boolean;
  alt?: string;
}) {
  const source = productPhotoSource(product);
  const sheet = source.kind === "sample" ? sheetImages[source.sheet] : null;
  const view = source.kind === "sample" ? source.view : 0;
  const [failedSheet, setFailedSheet] = useState<string>();
  if (sheet && failedSheet !== sheet) {
    return (
      <span className={"studio-photo " + className}>
        <img
          src={sheet}
          alt={alt}
          className={`view-${view}`}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailedSheet(sheet)}
        />
        {label && <em className="studio-photo-label">样板图</em>}
      </span>
    );
  }
  // 样板资源本身加载失败时退回真实封面路径；封面也缺图则落到安静的图标占位。
  return <ProductImage src={product.coverUrl} alt={alt} eager={eager} className={className} />;
}
