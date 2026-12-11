import { useState } from "react";
import { Modal } from "./StoreUI";

export function ConfirmReceipt({
  onConfirm,
  disabled,
}: {
  onConfirm: () => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="lm-btn primary compact"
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
