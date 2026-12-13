/**
 * 商品专属素材的打包入口。
 *
 * `catalog.json` 是对外的逐图清单（编码、用途、来源、示意或实拍、适用颜色、尺寸、
 * 裁切焦点与待核实项），本文件只负责把清单里的 `srcKey` 换成打包后的 URL。
 * 新增素材时两处都要改：加文件、在清单里登记，缺一不可（单元测试会核对）。
 *
 * 与既有 `assets/home/*.webp` 的关系：样板拼图仍然服务目录与购物袋等只拿到封面的位置；
 * 详情页改用这里的单件素材，避免把一整张四格拼图塞进详情主图。
 */
import type { MediaCatalog, MediaFrame } from "../../lib/productMediaSource";
import catalog from "./catalog.json";
import lampDetail from "./lm-spu-06-detail.webp";
import lampHero from "./lm-spu-06-hero.webp";
import lampGray from "./lm-spu-06-gray.webp";
import lampBlack from "./lm-spu-06-black.webp";
import trayDetail from "./lm-spu-07-detail.webp";
import trayHero from "./lm-spu-07-hero.webp";
import cupDetail from "./lm-spu-11-macro.webp";
import trayScene from "../detail/tray-entryway.webp";
import cupHero from "./lm-spu-11-hero.webp";
import cupScene from "../detail/cup-breakfast.webp";
import lampScene from "../detail/lamp-desk.webp";

/** 素材清单里 `srcKey` 到打包 URL 的唯一映射。 */
const urls: Record<string, string> = {
  "products/lm-spu-06-hero.webp": lampHero,
  "products/lm-spu-06-gray.webp": lampGray,
  "products/lm-spu-06-black.webp": lampBlack,
  "products/lm-spu-06-detail.webp": lampDetail,
  "products/lm-spu-11-hero.webp": cupHero,
  "products/lm-spu-11-macro.webp": cupDetail,
  "detail/tray-entryway.webp": trayScene,
  "products/lm-spu-07-hero.webp": trayHero,
  "products/lm-spu-07-detail.webp": trayDetail,
  "detail/lamp-desk.webp": lampScene,
  "detail/cup-breakfast.webp": cupScene,
};

export const mediaCatalog = catalog as unknown as MediaCatalog;

/** 取一张素材的最终地址；清单里登记了但没打包时返回 undefined，页面按缺图处理。 */
export function mediaUrl(srcKey: string): string | undefined {
  return urls[srcKey];
}

export function frameUrl(frame: MediaFrame): string | undefined {
  return mediaUrl(frame.srcKey);
}
