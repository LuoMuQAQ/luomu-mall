import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ShoppingBag } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import { money } from "../../lib/format";
import { withQuickPick } from "../../lib/pickRedirect";
import { ProductPhoto, samplePhotoNotice } from "../../components/ProductPhoto";
import { useStore } from "./StoreContext";
import { Feedback, Modal, Quantity, ResourceState } from "./StoreUI";
import type { ProductDetail } from "./types";

export interface Pick {
  id: number;
  skuId?: number;
  quantity?: number;
  /** true 表示选择来自地址（登录回跳、刷新、前进后退），恢复前要按当前库存复核。 */
  restored?: boolean;
}

interface RestoredSelection {
  skuId?: number;
  quantity: number;
  notice: string;
}

/**
 * 用当前商品的 SKU 复核地址里带回的选择：规格归属、在售、库存与 1–999 的件数。
 * 规格失效或库存减少时不用旧值继续，改成可解释的提示并要求顾客重新确认。
 */
function validateSelection(pick: Pick, product: ProductDetail): RestoredSelection | null {
  const fallback = product.skus.find((option) => option.stock > 0);
  const requested = pick.skuId === undefined ? undefined : product.skus.find((option) => option.id === pick.skuId);
  const wanted = pick.quantity ?? 1;

  if (pick.skuId !== undefined && !requested) {
    return { skuId: fallback?.id, quantity: 1, notice: "登录前选择的规格已失效，请重新选择规格后再加入购物袋。" };
  }
  if (requested && requested.stock <= 0) {
    return {
      skuId: fallback?.id,
      quantity: 1,
      notice: `登录前选择的「${requested.specSummary}」已售罄，请改选其它规格。`,
    };
  }
  const chosen = requested ?? fallback;
  if (!chosen) return { quantity: 1, notice: "该商品暂时售罄，暂时无法加入购物袋。" };
  const capped = Math.min(wanted, chosen.stock, 999);
  if (capped < wanted) {
    return {
      skuId: chosen.id,
      quantity: Math.max(1, capped),
      notice: `库存已减少为 ${chosen.stock} 件，数量调整为 ${Math.max(1, capped)} 件，请确认后加入购物袋。`,
    };
  }
  return {
    skuId: chosen.id,
    quantity: capped,
    notice: `已恢复登录前的选择：${chosen.specSummary} × ${capped}。确认后点「加入购物袋」。`,
  };
}

export function QuickShop({
  pick,
  onClose,
  onCommitted,
}: {
  pick: Pick;
  onClose: () => void;
  /** 加购成功后只清理地址里的快捷选购参数，弹窗继续显示结果。 */
  onCommitted?: () => void;
}) {
  const item = useResource<ProductDetail>(`/catalog/products/${pick.id}`);
  const [skuId, setSkuId] = useState(pick.skuId);
  const [quantity, setQuantity] = useState(pick.quantity ?? 1);
  const [restoreNotice, setRestoreNotice] = useState("");
  const { user, loading, refreshCart } = useStore();
  const action = useAction();
  const navigate = useNavigate();
  const location = useLocation();
  // 恢复只做一次：后续切规格、改数量都不应被旧地址覆盖。
  const pendingRestore = useRef(pick.restored ? pick : null);
  const product = item.data;
  const sku = product?.skus.find((option) => option.stock > 0 && (!skuId || option.id === skuId));
  const count = Math.min(quantity, sku?.stock ?? 0, 999);
  const photoNote = product && samplePhotoNotice(product, sku?.specSummary);

  useEffect(() => {
    const wanted = pendingRestore.current;
    if (!product || !wanted) return;
    pendingRestore.current = null;
    const restored = validateSelection(wanted, product);
    if (!restored) return;
    if (restored.skuId !== undefined) setSkuId(restored.skuId);
    setQuantity(restored.quantity);
    setRestoreNotice(restored.notice);
  }, [product]);

  function add() {
    if (!sku || !count) return;
    if (!user) {
      // 回跳地址 = 当前页（含专题、关键词、分类、价格、排序、分页与锚点）+ 本次选择。
      const here = location.pathname + location.search + location.hash;
      const redirect = withQuickPick(here, { id: pick.id, skuId: sku.id, quantity: count });
      navigate("/login" + query({ redirect }));
      return;
    }
    void action.run(async () => {
      await api("/cart/items", { method: "POST", json: { skuId: sku.id, quantity: count } });
      await refreshCart();
      onCommitted?.();
    }, "已加入购物袋");
  }

  return (
    <Modal title={product?.title ?? "选购商品"} onClose={onClose}>
      <ResourceState {...item} retry={item.reload} />
      {product && (
        <div className="quick-shop">
          <div className="quick-info">
            <ProductPhoto
              product={product}
              alt={photoNote ? `${product.title}，商品示意图` : `${product.title} 商品图`}
            />
            <div>
              {sku && <strong className="lm-price">{money(sku.priceCents)}</strong>}
              <p>{product.subtitle}</p>
              {photoNote && <p className="quick-photo-note">{photoNote}</p>}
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
                  onClick={() => { setSkuId(option.id); setQuantity(1); setRestoreNotice(""); action.clear(); }}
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
                onChange={(value) => { setQuantity(value); setRestoreNotice(""); action.clear(); }} />
              <span>库存 {sku.stock} 件</span>
              <strong>合计 {money(count * sku.priceCents)}</strong>
            </div>
          ) : (
            <p role="status">{product.skus.some((s) => s.stock > 0) ? "原规格已不可用，请重新选择。" : "暂时售罄"}</p>
          )}
          {restoreNotice && <p className="lm-restore-note" role="status">{restoreNotice}</p>}
          {!restoreNotice && count > 0 && quantity > count && (
            <p role="status">库存发生变化，请确认新的数量。</p>
          )}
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
