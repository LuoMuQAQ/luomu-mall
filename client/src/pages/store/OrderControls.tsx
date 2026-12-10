import { useState } from "react";
import { Modal } from "./StoreUI";

export function ConfirmReceipt({ onConfirm, disabled }: { onConfirm: () => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="store-button primary" disabled={disabled} onClick={() => setOpen(true)}>确认收货</button>
    {open && <Modal title="确认收货？" onClose={() => setOpen(false)}>
      <p>请确认已经收到商品。确认收货后，即可发表商品评价。</p>
      <div className="store-actions">
        <button type="button" className="store-button" onClick={() => setOpen(false)}>返回</button>
        <button type="button" className="store-button primary" onClick={() => { setOpen(false); onConfirm(); }}>确认收货</button>
      </div>
    </Modal>}
  </>;
}
