import { useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEventHandler, ReactNode, Ref } from "react";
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
  onError: onImageError,
}: {
  src?: string | null;
  alt?: string;
  eager?: boolean;
  className?: string;
  onError?: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    setFailed(undefined);
  }, [src]);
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
      key={src}
      className={`lm-img ${className}`}
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => {
        setFailed(src);
        onImageError?.();
      }}
    />
  );
}

export function Modal({
  title,
  onClose,
  onKeyDown,
  shouldRestoreFocus,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
  /** 卸载前若返回 false，则跳过自动把焦点还回触发按钮（例如改为跳转到购买区）。 */
  shouldRestoreFocus?: () => boolean;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const restoreRef = useRef(shouldRestoreFocus);
  restoreRef.current = shouldRestoreFocus;
  useEffect(() => {
    const dialog = ref.current;
    // 必须在 showModal() 抢焦点之前记录外部触发元素，并在弹窗关闭后绕开 inert 异步还回焦点。
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (restoreRef.current && !restoreRef.current()) return;
      if (!previous) return;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (restoreRef.current && !restoreRef.current()) return;
          if (previous.isConnected) previous.focus({ preventScroll: true });
        }),
      );
    };
  }, []);
  return (
    <dialog
      className={wide ? "lm-modal wide" : "lm-modal"}
      ref={ref}
      aria-label={title}
      onKeyDown={onKeyDown}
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

export type QuantityIssue = "empty" | "not-integer" | "out-of-range";

export interface QuantityInvalidInfo {
  issue: QuantityIssue;
  message: string;
}

export interface QuantityDraftState {
  dirty: boolean;
  validValue?: number;
  raw: string | null;
  liveInvalid: QuantityInvalidInfo | null;
  committedInvalid: QuantityInvalidInfo | null;
}

/**
 * 提交数量输入框的结果。调用方必须能分清四种情况，不能再用同一个 `undefined`
 * 同时表示「没有修改」与「输入无效」——那正是商品页把 1.5 静默当成 3 件的根因。
 */
export type QuantityCommitResult =
  | { status: "unchanged"; value: number }
  | { status: "changed"; value: number }
  | { status: "invalid"; issue: QuantityIssue; value: number; message: string };

export interface QuantityControl {
  /** 提交尚未失焦的输入值；`value` 一定是应当采用的数量（无效时是当前有效值）。 */
  commit: (notifyParent?: boolean) => QuantityCommitResult;
  /** 把焦点交回输入框：无效输入被拦截时用得上，顾客不必再找一次。 */
  focusInput: () => void;
  /** 保存失败后保留顾客输入的草稿，避免静默恢复旧值。 */
  keepDraft: (raw: string, committedError?: QuantityInvalidInfo | null) => void;
  /** 读取当前草稿校验状态（用于购物车勾选时复核未提交的草稿）。 */
  inspectDraft: () => QuantityDraftState;
}

function quantityRangeMessage(max: number, limit: number): string {
  return max < 1 ? "当前规格暂无库存。" : `请输入 1–${limit} 之间的整数（当前库存 ${max} 件）。`;
}

function formatQuantityIssue(nextIssue: QuantityIssue, max: number, limit: number): QuantityInvalidInfo {
  const range = quantityRangeMessage(max, limit);
  const message =
    nextIssue === "empty"
      ? `数量不能为空。${range}`
      : nextIssue === "not-integer"
        ? `只接受整数。${range}`
        : `数量超出可选范围。${range}`;
  return { issue: nextIssue, message };
}

function parseQuantityRaw(
  raw: string,
  max: number,
  limit: number,
): { ok: true; value: number } | { ok: false; info: QuantityInvalidInfo } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, info: formatQuantityIssue("empty", max, limit) };
  if (!/^\d+$/.test(trimmed)) return { ok: false, info: formatQuantityIssue("not-integer", max, limit) };
  const next = Number(trimmed);
  if (!Number.isSafeInteger(next) || next < 1 || next > limit) {
    return { ok: false, info: formatQuantityIssue("out-of-range", max, limit) };
  }
  return { ok: true, value: next };
}

export function Quantity({
  value,
  max,
  onChange,
  onDraftChange,
  disabled,
  label = "数量",
  controlRef,
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  onDraftChange?: (state: QuantityDraftState) => void;
  disabled?: boolean;
  label?: string;
  controlRef?: Ref<QuantityControl>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [issue, setIssue] = useState<QuantityInvalidInfo | null>(null);
  const draftRef = useRef<string | null>(null);
  const issueRef = useRef<QuantityInvalidInfo | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const limit = Math.max(1, Math.min(999, max));
  const messageId = useId();
  // 同一次交互里 blur 已经提交过、随后 click 再取一次时，闭包里的 value 还是旧值，
  // 所以最近一次生效的数量要记在 ref 上，保证两次取到的是同一个最终值。
  const latest = useRef(value);
  latest.current = value;

  function buildDraftState(
    raw: string | null,
    committedInvalid: QuantityInvalidInfo | null,
  ): QuantityDraftState {
    if (raw === null) {
      return {
        dirty: false,
        validValue: value,
        raw: null,
        liveInvalid: null,
        committedInvalid,
      };
    }
    const parsed = parseQuantityRaw(raw, max, limit);
    return {
      dirty: true,
      validValue: parsed.ok ? parsed.value : undefined,
      raw,
      liveInvalid: parsed.ok ? null : parsed.info,
      committedInvalid,
    };
  }

  function emitDraftState(raw: string | null, committedInvalid: QuantityInvalidInfo | null) {
    onDraftChange?.(buildDraftState(raw, committedInvalid));
  }

  function updateDraft(next: string | null) {
    draftRef.current = next;
    setDraft(next);
  }

  function updateIssue(next: QuantityInvalidInfo | null) {
    issueRef.current = next;
    setIssue(next);
  }

  function fail(nextIssue: QuantityIssue): QuantityCommitResult {
    const info = formatQuantityIssue(nextIssue, max, limit);
    updateIssue(info);
    emitDraftState(draftRef.current, info);
    return { status: "invalid", issue: nextIssue, value: latest.current, message: info.message };
  }

  function commit(notifyParent = true): QuantityCommitResult {
    const raw = draftRef.current;
    if (raw === null) {
      updateIssue(null);
      emitDraftState(null, null);
      return { status: "unchanged", value: latest.current };
    }
    if (disabled) {
      updateDraft(null);
      updateIssue(null);
      emitDraftState(null, null);
      return { status: "unchanged", value: latest.current };
    }
    const parsed = parseQuantityRaw(raw, max, limit);
    if (!parsed.ok) {
      // 保留草稿：失焦不能先把错误清掉，再让点击逻辑拿旧值继续。
      return fail(parsed.info.issue);
    }
    const next = parsed.value;
    updateDraft(null);
    updateIssue(null);
    emitDraftState(null, null);
    latest.current = next;
    if (next !== value) {
      if (notifyParent) onChange(next);
      return { status: "changed", value: next };
    }
    return { status: "unchanged", value: next };
  }

  useImperativeHandle(controlRef, () => ({
    commit,
    focusInput: () => inputRef.current?.focus(),
    keepDraft: (raw: string, committedError: QuantityInvalidInfo | null = null) => {
      updateDraft(raw);
      updateIssue(committedError);
      emitDraftState(raw, committedError);
    },
    inspectDraft: () => buildDraftState(draftRef.current, issueRef.current),
  }));

  function step(delta: number) {
    const result = commit(false);
    if (result.status === "invalid") return;
    const next = Math.min(Math.max(1, result.value + delta), limit);
    latest.current = next;
    if (next !== value) onChange(next);
  }

  const shownValue = draft ?? value;
  const shownNum = typeof shownValue === "number" ? shownValue : Number(shownValue);
  const canStepDown = Number.isSafeInteger(shownNum) ? shownNum > 1 : value > 1;
  const canStepUp = Number.isSafeInteger(shownNum) ? shownNum < limit : value < limit;

  return (
    <div className="lm-qty-field">
      <div className={issue ? "lm-qty is-invalid" : "lm-qty"}>
        <button
          type="button"
          disabled={disabled || !canStepDown}
          aria-label={`减少${label}`}
          onClick={() => step(-1)}
        >
          <Minus size={15} />
        </button>
        <input
          ref={inputRef}
          aria-label={label}
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? messageId : undefined}
          type="text"
          inputMode="numeric"
          value={shownValue}
          disabled={disabled}
          onChange={(event) => {
            // 顾客一开始修改就收起上一次的错误，提交时再判定。
            const nextRaw = event.target.value;
            if (issueRef.current) updateIssue(null);
            updateDraft(nextRaw);
            emitDraftState(nextRaw, null);
          }}
          onBlur={() => {
            commit(true);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (commit(true).status !== "invalid") event.currentTarget.blur();
          }}
        />
        <button
          type="button"
          disabled={disabled || !canStepUp}
          aria-label={`增加${label}`}
          onClick={() => step(1)}
        >
          <Plus size={15} />
        </button>
      </div>
      {issue && (
        <p className="lm-qty-msg" id={messageId} role="alert">
          {issue.message}
        </p>
      )}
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
