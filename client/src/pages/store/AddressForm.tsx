import type { FormEvent } from "react";
import { api, useAction } from "../../lib/api";
import { Feedback, Modal } from "./StoreUI";
import type { Address } from "./types";

const regionFields = [
  { name: "province", label: "省份", autoComplete: "shipping address-level1" },
  { name: "city", label: "城市", autoComplete: "shipping address-level2" },
  { name: "district", label: "区 / 县", autoComplete: "shipping address-level3" },
] as const;

export function AddressForm({
  address,
  onSave,
  onClose,
}: {
  address?: Address;
  onSave: (address: Address) => void;
  onClose: () => void;
}) {
  const action = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name)).trim();
    const fields = {
      recipientName: field("recipientName"),
      phone: field("phone"),
      province: field("province"),
      city: field("city"),
      district: field("district"),
      detail: field("detail"),
    };
    const isDefault = data.has("isDefault");
    void action.run(async () => {
      if (Object.values(fields).some((value) => !value)) throw new Error("请填写完整的收货地址。");
      if (fields.phone.length < 5) throw new Error("收货电话至少需要 5 个字符。");
      const saved = address
        ? await api<Address>(`/addresses/${address.id}`, {
            method: "PATCH",
            json: { ...fields, ...(isDefault ? { isDefault: true } : {}) },
          })
        : await api<Address>("/addresses", { method: "POST", json: { ...fields, isDefault } });
      onSave(saved);
    });
  }

  return (
    <Modal
      title={address ? "编辑收货地址" : "新增收货地址"}
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <form className="lm-address-form" onSubmit={submit}>
        <Feedback error={action.error} />
        <div className="lm-form-row cols-2">
          <label className="lm-field">
            收货人
            <input
              name="recipientName"
              autoComplete="shipping name"
              required
              maxLength={80}
              disabled={action.busy}
              defaultValue={address?.recipientName}
            />
          </label>
          <label className="lm-field">
            收货电话
            <input
              name="phone"
              type="tel"
              autoComplete="shipping tel"
              required
              minLength={5}
              maxLength={24}
              disabled={action.busy}
              defaultValue={address?.phone}
            />
          </label>
        </div>
        <div className="lm-form-row cols-3">
          {regionFields.map(({ name, label, autoComplete }) => (
            <label key={name} className="lm-field">
              {label}
              <input
                name={name}
                autoComplete={autoComplete}
                required
                maxLength={60}
                disabled={action.busy}
                defaultValue={address?.[name]}
              />
            </label>
          ))}
        </div>
        <label className="lm-field">
          详细地址
          <textarea
            name="detail"
            autoComplete="shipping street-address"
            rows={3}
            required
            maxLength={255}
            disabled={action.busy}
            defaultValue={address?.detail}
          />
        </label>
        <label className="lm-check-row">
          <input
            type="checkbox"
            name="isDefault"
            disabled={action.busy || Boolean(address?.isDefault)}
            defaultChecked={Boolean(address?.isDefault)}
          />
          <span>{address?.isDefault ? "当前为默认收货地址" : "设为默认收货地址"}</span>
        </label>
        <div className="lm-actions lm-modal-actions">
          <button className="lm-btn" type="button" disabled={action.busy} onClick={onClose}>
            取消
          </button>
          <button className="lm-btn primary" disabled={action.busy}>
            {action.busy ? "正在保存…" : "保存地址"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
