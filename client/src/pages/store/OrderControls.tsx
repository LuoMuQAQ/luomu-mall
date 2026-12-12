import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Modal } from "./StoreUI";

/**
 * 订单号：等宽排版、允许任意换行，并提供一个轻量复制按钮。
 * 剪贴板不可用时不弹窗打断，只在原处说明原因，并把订单号选中，
 * 让顾客用系统复制完成同一件事。
 */
export function CopyOrderNo({ orderNo, label = "订单号" }: { orderNo: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef(0);
  const valueRef = useRef<HTMLElement>(null);

  useEffect(() => {
    return () => window.clearTimeout(timer.current);
  }, []);

  async function copy() {
    setError("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("unavailable");
      await navigator.clipboard.writeText(orderNo);
    } catch {
      setCopied(false);
      setError("未能访问剪贴板，已选中订单号，可手动复制。");
      const value = valueRef.current;
      const selection = window.getSelection();
      if (value && selection) {
        const range = document.createRange();
        range.selectNodeContents(value);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2400);
  }

  return (
    <span className="acc-orderno">
      <span className="acc-label">{label}</span>
      <b className="acc-orderno-value" ref={valueRef}>
        {orderNo}
      </b>
      <button
        type="button"
        className="acc-copy"
        onClick={() => void copy()}
        aria-label={copied ? `订单号 ${orderNo} 已复制` : `复制订单号 ${orderNo}`}
      >
        {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        <span aria-hidden="true">{copied ? "已复制" : "复制"}</span>
      </button>
      <span className={error ? "acc-copy-note is-error" : "acc-copy-note"} role="status">
        {error || (copied ? "订单号已复制到剪贴板。" : "")}
      </span>
    </span>
  );
}

export function ConfirmReceipt({
  onConfirm,
  disabled,
  compact = true,
}: {
  onConfirm: () => void;
  disabled: boolean;
  /** 列表行里用紧凑尺寸，详情第一屏的主操作保持 44px。 */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={compact ? "lm-btn primary compact" : "lm-btn primary"}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        确认收货
      </button>
      {open && (
        <Modal title="确认收货？" onClose={() => setOpen(false)}>
          <p className="lm-modal-copy">
            请确认已经收到商品。确认收货后系统将累积会员消费额并解锁商品评价。
          </p>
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
              确认收货
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
