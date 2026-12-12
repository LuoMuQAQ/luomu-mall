import { ProductImage } from "../pages/store/StoreUI";
import daily from "../assets/home/daily.webp";
import objects from "../assets/home/objects.webp";
import office from "../assets/home/office.webp";
import reading from "../assets/home/reading.webp";

/**
 * 样板棚拍图。四张拼图各含四个商品方图，按左上、右上、左下、右下阅读。
 * 只有编码与其默认封面同时吻合时才启用，绝不按标题、数组下标或自增 ID 猜图。
 */
const sheets = [
  { image: daily, codes: ["11", "08", "07", "06"] },
  { image: objects, codes: ["05", "01", "12", "09"] },
  { image: office, codes: ["02", "03", "04", "10"] },
  { image: reading, codes: ["13", "14", "15", "16"] },
] as const;

/** 后端约定的默认占位封面；只有这一个路径形态允许被样板图替换。 */
const defaultCoverPattern = /^\/images\/products\/spu-(\d{2})\.svg$/;
const spuPattern = /^LM-SPU-(\d{2})$/;

export type ProductPhotoSource =
  | { kind: "sample"; image: string; view: number; code: string }
  | { kind: "cover"; src?: string | null };

interface PhotoInput {
  spuCode?: string | null;
  coverUrl?: string | null;
}

/**
 * 决定一件商品用真实封面还是样板棚拍图。
 *
 * - 有 `spuCode` 时，封面必须正是该编码的默认图，才换成样板图；
 * - 只有 `coverUrl` 时，仅接受精确匹配默认图路径的白名单；
 * - 上传主图、相册与订单快照一律使用真实图片。
 */
export function productPhotoSource(product: PhotoInput): ProductPhotoSource {
  const coverMatch = product.coverUrl ? defaultCoverPattern.exec(product.coverUrl) : null;
  const spuMatch = product.spuCode ? spuPattern.exec(product.spuCode) : null;

  const code = spuMatch?.[1] ?? coverMatch?.[1];
  if (!code) return { kind: "cover", src: product.coverUrl };
  if (spuMatch && !coverMatch) return { kind: "cover", src: product.coverUrl };
  if (spuMatch && coverMatch && spuMatch[1] !== coverMatch[1]) {
    return { kind: "cover", src: product.coverUrl };
  }

  const sheet = sheets.find((entry) => (entry.codes as readonly string[]).includes(code));
  if (!sheet) return { kind: "cover", src: product.coverUrl };
  return {
    kind: "sample",
    image: sheet.image,
    view: (sheet.codes as readonly string[]).indexOf(code),
    code,
  };
}

/**
 * 统一商品图：真实上传优先，缺图时安静回退到图标占位。
 * `label` 用于后台标出图片来源，让运营者分得清样板图与上传图。
 */
export function ProductPhoto({
  product,
  eager = false,
  className = "",
  label = false,
}: {
  product: PhotoInput;
  eager?: boolean;
  className?: string;
  label?: boolean;
}) {
  const source = productPhotoSource(product);
  if (source.kind === "sample") {
    return (
      <span className={"studio-photo " + className}>
        <img
          src={source.image}
          alt=""
          className={`view-${source.view}`}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
        />
        {label && <em className="studio-photo-label">样板图</em>}
      </span>
    );
  }
  return <ProductImage src={source.src} alt="" eager={eager} className={className} />;
}