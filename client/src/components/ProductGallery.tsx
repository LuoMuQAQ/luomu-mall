import { useEffect, useRef, useState } from "react";
import type { ReactNode, TouchEvent } from "react";
import { ChevronLeft, ChevronRight, Maximize2 } from "lucide-react";
import type { FrameNotice, MediaOrigin, MediaRole } from "../lib/productMediaSource";
import { Modal, ProductImage } from "../pages/store/StoreUI";

/** 图库里的一张图；保留规格绑定与来源字段，供切色与大图查看器复用。 */
export interface GalleryImage {
  id: string;
  role: MediaRole;
  url: string;
  alt: string;
  origin?: MediaOrigin;
  colors?: string[] | null;
  colorVerified?: boolean;
  notice?: FrameNotice | null;
  caption?: string | null;
  /** 若该帧由外层用自定义组件渲染（例如四宫格拼图），直接传入。 */
  render?: () => ReactNode;
}

const SWIPE_MIN_DX = 48;
const SWIPE_RATIO = 1.5;

function useHorizontalSwipe(enabled: boolean, onStep: (delta: number) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const multiTouch = useRef(false);

  return {
    onTouchStart: (event: TouchEvent) => {
      if (!enabled) return;
      if (event.touches.length > 1) {
        multiTouch.current = true;
        start.current = null;
        return;
      }
      multiTouch.current = false;
      const touch = event.touches[0];
      if (touch) start.current = { x: touch.clientX, y: touch.clientY };
    },
    onTouchMove: (event: TouchEvent) => {
      if (event.touches.length > 1) {
        multiTouch.current = true;
        start.current = null;
      }
    },
    onTouchEnd: (event: TouchEvent) => {
      if (!enabled) return;
      if (multiTouch.current) {
        if (event.touches.length === 0) multiTouch.current = false;
        start.current = null;
        return;
      }
      const origin = start.current;
      start.current = null;
      if (!origin) return;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Math.abs(dx) >= SWIPE_MIN_DX && Math.abs(dx) > Math.abs(dy) * SWIPE_RATIO) {
        onStep(dx < 0 ? 1 : -1);
      }
    },
    onTouchCancel: () => {
      start.current = null;
      multiTouch.current = false;
    },
  };
}

/**
 * 详情页图库：稳定比例的舞台 + 图旁的来源说明 + 只在多图时出现的缩略图。
 *
 * - 支持手机横向轻扫切换（纵向滚动、轻微抖动与多点缩放不误触），不自动轮播；
 * - 缩略图用 `aria-pressed` 标出选中态，键盘可用方向键在缩略图之间移动；
 * - 图片失败按 URL 记录并通过 `onImageError` 通知外层筛除或切换回退分支，避免循环重试。
 */
export function ProductGallery({
  title,
  images,
  index,
  onIndexChange,
  onZoom,
  onImageError,
  fallback,
  canZoom = true,
  activeNotice,
}: {
  title: string;
  images: GalleryImage[];
  index: number;
  onIndexChange: (index: number) => void;
  onZoom: (id: string) => void;
  onImageError?: (image: GalleryImage) => void;
  /** 专属主图失败时的回退渲染（例如切回拼图或真实封面）。 */
  fallback?: ReactNode;
  canZoom?: boolean;
  /** 回退后外层可覆盖当前展示的说明，保证图与说明同步切换。 */
  activeNotice?: FrameNotice | null;
}) {
  const safeIndex = images.length ? Math.min(Math.max(0, index), images.length - 1) : 0;
  const current = images[safeIndex];
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [failedUrls, setFailedUrls] = useState<string[]>([]);

  const imagesKey = images.map((img) => img.url).join("|");
  useEffect(() => {
    setFailedUrls([]);
  }, [imagesKey]);

  const broken = !current || failedUrls.includes(current.url);
  const swipe = useHorizontalSwipe(images.length > 1, (delta) => {
    const next = (safeIndex + delta + images.length) % images.length;
    onIndexChange(next);
  });

  if (!current) {
    return (
      <div className="lm-detail-gallery dtl-gallery">
        <div className="dtl-stage lm-detail-stage" aria-label="商品暂无图片">
          {fallback ?? <ProductImage src={undefined} alt={title} />}
        </div>
      </div>
    );
  }

  const noticeToShow = activeNotice !== undefined ? activeNotice : current.notice;
  const showZoom = canZoom && (!broken || Boolean(fallback));

  return (
    <div className="lm-detail-gallery dtl-gallery">
      <div className="dtl-stage lm-detail-stage" {...swipe}>
        {current.render ? (
          current.render()
        ) : broken ? (
          fallback ?? <ProductImage src={undefined} alt={current.alt} />
        ) : (
          <img
            key={current.url}
            className="lm-img dtl-stage-img"
            src={current.url}
            alt={current.alt}
            loading="eager"
            decoding="async"
            onError={() => {
              setFailedUrls((prev) => (prev.includes(current.url) ? prev : [...prev, current.url]));
              onImageError?.(current);
            }}
          />
        )}
        {showZoom && (
          <button
            type="button"
            className="dtl-zoom"
            onClick={() => onZoom(current.id)}
            aria-label="查看大图"
          >
            <Maximize2 size={15} aria-hidden="true" />
            查看大图
          </button>
        )}
      </div>

      {noticeToShow && (
        <p
          className={noticeToShow.tone === "warning" ? "dtl-photo-note is-warning" : "dtl-photo-note"}
        >
          <span className="dtl-photo-badge">{noticeToShow.badge}</span>
          <span>{noticeToShow.text}</span>
        </p>
      )}

      {images.length > 1 && (
        <div className="lm-detail-thumbs dtl-thumbs" role="group" aria-label="商品图集">
          {images.map((image, itemIndex) => (
            <button
              key={image.id}
              type="button"
              ref={(node) => {
                thumbRefs.current[itemIndex] = node;
              }}
              aria-pressed={itemIndex === safeIndex}
              aria-label={`查看商品图 ${itemIndex + 1}`}
              onClick={() => onIndexChange(itemIndex)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const next =
                  event.key === "ArrowLeft"
                    ? (itemIndex - 1 + images.length) % images.length
                    : (itemIndex + 1) % images.length;
                onIndexChange(next);
                thumbRefs.current[next]?.focus();
              }}
            >
              {/* 当前缩略图与主图同步发起加载，让浏览器合并请求。失败后不再请求同一地址。 */}
              <ProductImage
                src={failedUrls.includes(image.url) ? undefined : image.url}
                eager={itemIndex === safeIndex}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 查看大图：可浏览全部可用画面，支持手机横向轻扫、左右方向键（包括焦点在关闭按钮时）与 Esc 关闭。
 * 普通关闭/Esc 回到原触发控件并保留滚动位置；主动点「回到购买区」时不抢回焦点。
 */
export function PhotoViewer({
  title,
  frames,
  activeId,
  onChange,
  onClose,
  onBackToBuy,
  onImageError,
}: {
  title: string;
  frames: GalleryImage[];
  activeId: string;
  onChange: (id: string) => void;
  onClose: () => void;
  onBackToBuy: () => void;
  onImageError?: (frame: GalleryImage) => void;
}) {
  const index = Math.max(0, frames.findIndex((frame) => frame.id === activeId));
  const frame = frames[index];
  const suppressRestoreFocus = useRef(false);

  const swipe = useHorizontalSwipe(frames.length > 1, (delta) => {
    const next = (index + delta + frames.length) % frames.length;
    onChange(frames[next].id);
  });

  if (!frame) return null;
  const step = (delta: number) => {
    if (frames.length < 2) return;
    const next = (index + delta + frames.length) % frames.length;
    onChange(frames[next].id);
  };

  return (
    <Modal
      title={`${title} · 图片 ${index + 1}/${frames.length}`}
      onClose={onClose}
      wide
      shouldRestoreFocus={() => !suppressRestoreFocus.current}
      onKeyDown={(event) => {
        if (frames.length < 2 || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          event.stopPropagation();
          step(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          step(1);
        }
      }}
    >
      <div className="lm-photo-viewer">
        <div className="lm-photo-viewer-stage" {...swipe}>
          {frame.render ? (
            frame.render()
          ) : (
            <ProductImage
              key={frame.url}
              src={frame.url}
              alt={frame.alt}
              eager
              className="lm-photo-viewer-img"
              onError={() => onImageError?.(frame)}
            />
          )}
        </div>
        {frame.notice && (
          <p
            className={
              frame.notice.tone === "warning" ? "dtl-photo-note is-warning" : "dtl-photo-note"
            }
          >
            <span className="dtl-photo-badge">{frame.notice.badge}</span>
            <span>{frame.notice.text}</span>
          </p>
        )}
        {frame.caption && <p className="lm-photo-viewer-cap">{frame.caption}</p>}
        {frames.length > 1 && (
          <div className="lm-photo-viewer-bar">
            <button
              type="button"
              className="lm-icon-btn"
              aria-label="上一张"
              onClick={() => step(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <div className="lm-photo-viewer-strip">
              {frames.map((item, itemIndex) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={itemIndex === index}
                  aria-label={`查看第 ${itemIndex + 1} 张`}
                  onClick={() => onChange(item.id)}
                >
                  <ProductImage src={item.url} />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="lm-icon-btn"
              aria-label="下一张"
              onClick={() => step(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
        <div className="lm-photo-viewer-actions">
          <button
            type="button"
            className="lm-btn"
            onClick={() => {
              suppressRestoreFocus.current = true;
              onBackToBuy();
            }}
          >
            回到购买区
          </button>
          <button type="button" className="lm-btn primary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </Modal>
  );
}
