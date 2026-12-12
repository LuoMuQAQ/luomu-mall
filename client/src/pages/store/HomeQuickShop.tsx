import { useState } from "react";
import { ArrowRight, Check, ShoppingBag } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import { money } from "../../lib/format";
import { useStore } from "./StoreContext";
import { Feedback, Modal, Quantity, ResourceState } from "./StoreUI";
import type { ProductDetail } from "./types";
import { ProductPhoto } from "../../components/ProductPhoto";

export interface Pick {
  id: number;
  skuId?: number;
  quantity?: number;
}

export function QuickShop({ pick, onClose }: { pick: Pick; onClose: () => void }) {
  const item = useResource<ProductDetail>(`/catalog/products/${pick.id}`);
  const [skuId, setSkuId] = useState(pick.skuId);
  const [quantity, setQuantity] = useState(pick.quantity ?? 1);
  const { user, loading, refreshCart } = useStore();
  const action = useAction();
  const navigate = useNavigate();
  const product = item.data;
  const sku = product?.skus.find((option) => option.stock > 0 && (!skuId || option.id === skuId));
  const count = Math.min(quantity, sku?.stock ?? 0, 999);

  function add() {
    if (!sku || !count) return;
    if (!user) {
      const redirect = "/" + query({ pick: pick.id, sku: sku.id, qty: count });
      navigate("/login" + query({ redirect }));
      return;
    }
    void action.run(async () => {
      await api("/cart/items", { method: "POST", json: { skuId: sku.id, quantity: count } });
      await refreshCart();
    }, "已加入购物袋");
  }

  return (
    <Modal title={product?.title ?? "选购商品"} onClose={onClose}>
      <ResourceState {...item} retry={item.reload} />
      {product && (
        <div className="quick-shop">
          <div className="quick-info">
            <ProductPhoto product={product} />
            <div>
              {sku && <strong className="lm-price">{money(sku.priceCents)}</strong>}
              <p>{product.subtitle}</p>
              <Link to={`/products/${product.id}`}>查看商品详情 <ArrowRight size={14} /></Link>
            </div>
          </div>
          <fieldset className="lm-sku-group">
            <legend>选择规格</legend>
            <div className="lm-actions">
              {product.skus.map((option) => (
                <button
                  type="button"
                  className="lm-sku-btn"
                  key={option.id}
                  aria-pressed={sku?.id === option.id}
                  disabled={option.stock < 1 || action.busy}
                  onClick={() => { setSkuId(option.id); setQuantity(1); action.clear(); }}
                >
                  {sku?.id === option.id && <Check size={14} />}
                  {option.specSummary}{option.stock < 1 && " · 售罄"}
                </button>
              ))}
            </div>
          </fieldset>
          {sku ? (
            <div className="quick-quantity">
              <Quantity key={sku.id} value={count} max={sku.stock} disabled={action.busy}
                onChange={(value) => { setQuantity(value); action.clear(); }} />
              <span>库存 {sku.stock} 件</span>
              <strong>合计 {money(count * sku.priceCents)}</strong>
            </div>
          ) : (
            <p role="status">{product.skus.some((s) => s.stock > 0) ? "原规格已不可用，请重新选择。" : "暂时售罄"}</p>
          )}
          {count > 0 && quantity > count && <p role="status">库存发生变化，请确认新的数量。</p>}
          <Feedback error={action.error} notice={action.notice} />
          {action.notice ? (
            <Link className="lm-btn primary" to="/cart">查看购物袋 <ArrowRight size={16} /></Link>
          ) : (
            <button type="button" className="lm-btn primary" onClick={add} disabled={!sku || loading || action.busy}>
              <ShoppingBag size={17} /> {action.busy ? "加入中…" : user ? "加入购物袋" : "登录后加入购物袋"}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
