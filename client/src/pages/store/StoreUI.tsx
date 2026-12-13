import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { ChevronLeft, ChevronRight, ImageOff, Minus, Plus, Star, X } from "lucide-react";
import { money, number } from "../../lib/format";
import type { Coupon } from "./types";

export function Feedback({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      {error && (
        <p className="lm-feedback error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="lm-feedback notice" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

export function ResourceState({
  loading,
  error,
  retry,
  label = "正在加载…",
}: {
  loading?: boolean;
  error?: string;
  retry?: () => void;
  label?: string;
}) {
  if (loading) {
    return (
      <p className="lm-loading" role="status">
        {label}
      </p>
    );
  }
  if (!error) return null;
  return (
    <div className="lm-resource-error">
      <Feedback error={error} />
      {retry && (
        <button type="button" className="lm-btn" onClick={retry}>
          重试
        </button>
      )}
    </div>
  );
}

/** 预留图片比例的加载占位，避免数据返回时按钮移位。 */
export function Skeleton({
  count = 4,
  ratio = "square",
  label = "正在载入商品",
}: {
  count?: number;
  ratio?: "square" | "text";
  label?: string;
}) {
  return (
    <div className="lm-skeleton-grid" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="lm-skeleton-item" aria-hidden="true">
          {ratio === "square" && <span className="lm-skeleton-block" />}
          <span className="lm-skeleton-line" />
          <span className="lm-skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="lm-empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}) {
  if (totalPages < 2 && page <= 1) return null;
  return (
    <nav className="lm-pagination" aria-label="分页导航">
      <button
        type="button"
        className="lm-icon-btn"
        aria-label="上一页"
        disabled={page <= 1}
        onClick={() => onChange(Math.min(page - 1, Math.max(1, totalPages)))}
      >
        <ChevronLeft size={18} />
      </button>
      <span>
        第 {number(page)} 页 / 共 {number(Math.max(1, totalPages))} 页
      </span>
      <button
        type="button"
        className="lm-icon-btn"
        aria-label="下一页"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        <ChevronRight size={18} />
      </button>
    </nav>
  );
}

export function ProductImage({
  src,
  alt = "",
  eager = false,
  className = "",
}: {
  src?: string | null;
  alt?: string;
  eager?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState<string>();
  if (!src || src === failed) {
    return (
      <span
        className={`lm-img-fallback ${className}`}
        role={alt ? "img" : undefined}
        aria-label={alt ? `${alt}（暂无图片）` : undefined}
      >
        <ImageOff size={22} aria-hidden="true" />
      </span>
    );
  }
  return (
    <img
      className={`lm-img ${className}`}
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(src)}
    />
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      className={wide ? "lm-modal wide" : "lm-modal"}
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="lm-modal-head">
        <h2>{title}</h2>
        <button type="button" className="lm-icon-btn" aria-label="关闭" onClick={onClose}>
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function ReviewPhotos({ images }: { images: string[] }) {
  const [active, setActive] = useState<number | null>(null);
  return (
    <>
      {images.length > 0 && (
        <div className="lm-review-photos">
          {images.map((src, index) => (
            <button
              type="button"
              key={`${src}-${index}`}
              aria-label={`放大第 ${index + 1} 张评价图片`}
              onClick={() => setActive(index)}
            >
              <ProductImage src={src} />
            </button>
          ))}
        </div>
      )}
      {active !== null && (
        <Modal title={`评价图片 ${active + 1} / ${images.length}`} onClose={() => setActive(null)}>
          <ProductImage src={images[active]} alt="顾客晒图" className="lm-review-large" eager />
          <Pagination
            page={active + 1}
            totalPages={images.length}
            onChange={(nextPage) => setActive(nextPage - 1)}
          />
        </Modal>
      )}
    </>
  );
}

export function Rating({ value }: { value: number }) {
  return (
    <span className="lm-rating" aria-label={`评分 ${value.toFixed(1)} / 5`}>
      <Star size={13} fill="currentColor" aria-hidden="true" />
      <span>{value.toFixed(1)}</span>
    </span>
  );
}

export interface QuantityControl {
  /** 提交尚未失焦的输入值，返回实际生效的数量；没有待提交内容时返回 undefined。 */
  commit: () => number | undefined;
}

export function Quantity({
  value,
  max,
  onChange,
  disabled,
  label = "数量",
  controlRef,
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  label?: string;
  controlRef?: Ref<QuantityControl>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const limit = Math.max(1, Math.min(999, max));

  function updateDraft(next: string | null) {
    draftRef.current = next;
    setDraft(next);
  }

  function commit(): number | undefined {
    if (disabled) {
      updateDraft(null);
      return undefined;
    }
    const raw = draftRef.current;
    if (raw === null) return undefined;
    updateDraft(null);
    if (!raw.trim() || !Number.isInteger(Number(raw))) return undefined;
    const next = Math.min(Math.max(1, Number(raw)), limit);
    if (next !== value) onChange(next);
    return next;
  }

  useImperativeHandle(controlRef, () => ({ commit }));

  function step(delta: number) {
    const committed = commit();
    const base = committed ?? value;
    onChange(Math.min(Math.max(1, base + delta), limit));
  }

  return (
    <div className="lm-qty">
      <button
        type="button"
        disabled={disabled || value <= 1}
        aria-label={`减少${label}`}
        onClick={() => step(-1)}
      >
        <Minus size={15} />
      </button>
      <input
        aria-label={label}
        type="text"
        inputMode="numeric"
        value={draft ?? value}
        disabled={disabled}
        onChange={(event) => updateDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        disabled={disabled || value >= limit}
        aria-label={`增加${label}`}
        onClick={() => step(1)}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}

export function ConfirmButton({
  children,
  title,
  description,
  onConfirm,
  disabled,
}: {
  children: ReactNode;
  title: string;
  description: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="lm-btn danger" disabled={disabled} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)}>
          <p className="lm-modal-copy">{description}</p>
          <div className="lm-actions lm-modal-actions">
            <button type="button" className="lm-btn" onClick={() => setOpen(false)}>
              返回
            </button>
            <button
              type="button"
              className="lm-btn primary"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              确认
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function couponValue(coupon: Coupon): string {
  if (coupon.discountType === "FIXED") {
    const yuan = coupon.discountValue / 100;
    return `减 ¥${Number.isInteger(yuan) ? yuan : yuan.toFixed(2)}`;
  }
  const rate = 100 - coupon.discountValue;
  return `${rate % 10 === 0 ? rate / 10 : rate} 折`;
}
