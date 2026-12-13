import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ShoppingBag } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import { money } from "../../lib/format";
import { resolveQuickPick, withQuickPick } from "../../lib/pickRedirect";
import { ProductPhoto, samplePhotoNotice } from "../../components/ProductPhoto";
import { useStore } from "./StoreContext";
import { Feedback, Modal, Quantity, ResourceState } from "./StoreUI";
import type { QuantityControl } from "./StoreUI";
import type { ProductDetail, Sku } from "./types";

export interface Pick {
  id: number;
  skuId?: number;
  quantity?: number;
  /** true 表示选择来自地址（登录回跳、刷新、前进后退），恢复前要按当前库存复核。 */
  restored?: boolean;
  skuInvalid?: boolean;
  quantityInvalid?: boolean;
}

function clampQuantity(value: number, stock: number) {
  return Math.max(1, Math.min(value, stock, 999));
}

/**
 * 快捷选购弹窗。地址恢复的判定全部交给 `resolveQuickPick`，这里只负责展示与交互：
 * 原规格失效时清空选中态、数量需确认时先让顾客确认，成功后保留弹窗展示结果。
 */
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
  const [skuId, setSkuId] = useState<number>();
  const [quantity, setQuantity] = useState(1);
  const [restoreNotice, setRestoreNotice] = useState("");
  const [needsQuantityConfirm, setNeedsQuantityConfirm] = useState(false);
  const [selectionBlocked, setSelectionBlocked] = useState(false);
  const [restorePending, setRestorePending] = useState(Boolean(pick.restored));
  const { user, loading, refreshCart, sessionGeneration, isSessionCurrent } = useStore();
  const action = useAction();
  const navigate = useNavigate();
  const location = useLocation();
  // 恢复只做一次：后续切规格、改数量都不应被旧地址覆盖。
  const pendingRestore = useRef(pick.restored ? pick : null);
  const quantityControl = useRef<QuantityControl>(null);
  const alive = useRef(true);
  const request = useRef<AbortController | null>(null);
  const product = item.data;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!product) return;
    const wanted = pendingRestore.current;
    pendingRestore.current = null;
    if (!wanted) {
      setRestorePending(false);
      return;
    }
    const resolved = resolveQuickPick(wanted, product);
    setSkuId(resolved.skuId);
    setQuantity(resolved.quantity);
    setRestoreNotice(resolved.notice);
    setNeedsQuantityConfirm(resolved.needsQuantityConfirm);
    setSelectionBlocked(resolved.status === "reselect" || resolved.status === "soldout");
    setRestorePending(false);
  }, [product]);

  const sku = restorePending
    ? undefined
    : product?.skus.find((option) => option.stock > 0 && option.id === skuId) ??
      (selectionBlocked ? undefined : product?.skus.find((option) => option.stock > 0));
  const count = sku ? clampQuantity(quantity, sku.stock) : 0;
  const soldOut = Boolean(product && !product.skus.some((option) => option.stock > 0));
  const photoNote = product && samplePhotoNotice(product, sku?.specSummary);
  // 本地打开时商品刚好售罄也要说明原因；地址回跳的结论已经带有提示。
  const statusNotice =
    restoreNotice || (soldOut && !sku ? "该商品暂时售罄，暂时无法加入购物袋。" : "");
  const noticeWarning =
    needsQuantityConfirm || selectionBlocked || (!restoreNotice && Boolean(soldOut && !sku));

  function changeQuantity(value: number) {
    setQuantity(value);
    setRestoreNotice("");
    setNeedsQuantityConfirm(false);
    action.clear();
  }

  function selectSku(option: Sku) {
    if (option.stock < 1 || action.busy) return;
    // 重复点击同一颜色保留当前有效数量；真正切换颜色才按既有规则回到 1 件。
    if (sku?.id !== option.id) setQuantity(1);
    setSkuId(option.id);
    setSelectionBlocked(false);
    setRestoreNotice("");
    setNeedsQuantityConfirm(false);
    action.clear();
  }

  function confirmQuantity() {
    setNeedsQuantityConfirm(false);
    setRestoreNotice("");
    action.clear();
  }

  function add() {
    if (!sku || action.busy) return;
    // 输入框可能尚未失焦（尤其触屏）：先提交最终值，再按这个值展示与请求。
    const committed = quantityControl.current?.commit();
    if (needsQuantityConfirm && committed === undefined) return;
    const finalQuantity = clampQuantity(committed ?? quantity, sku.stock);
    setQuantity(finalQuantity);
    setNeedsQuantityConfirm(false);
    setRestoreNotice("");
    if (!user) {
      // 回跳地址 = 当前页（含专题、关键词、分类、价格、排序、分页与锚点）+ 本次选择。
      const here = location.pathname + location.search + location.hash;
      const redirect = withQuickPick(here, { id: pick.id, skuId: sku.id, quantity: finalQuantity });
      navigate("/login" + query({ redirect }));
      return;
    }
    const generation = sessionGeneration;
    const controller = new AbortController();
    request.current = controller;
    void action.run(async () => {
      try {
        await api("/cart/items", {
          method: "POST",
          json: { skuId: sku.id, quantity: finalQuantity },
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        throw error;
      }
      // 关闭弹窗、切换账户或打开另一件商品后，旧响应不得改动当前界面。
      if (!alive.current || !isSessionCurrent(generation)) return;
      await refreshCart();
      if (!alive.current || !isSessionCurrent(generation)) return;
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
                  onClick={() => selectSku(option)}
                >
                  {sku?.id === option.id && <Check size={14} />}
                  {option.specSummary}{option.stock < 1 && " · 售罄"}
                </button>
              ))}
            </div>
          </fieldset>
          {sku && (
            <div className="quick-quantity">
              <Quantity
                key={sku.id}
                value={count}
                max={sku.stock}
                disabled={action.busy}
                controlRef={quantityControl}
                onChange={changeQuantity}
              />
              <span>库存 {sku.stock} 件</span>
              <strong>合计 {money(count * sku.priceCents)}</strong>
            </div>
          )}
          {statusNotice && (
            <div
              className={noticeWarning ? "lm-restore-note is-warning" : "lm-restore-note"}
              role="status"
            >
              <span>{statusNotice}</span>
              {needsQuantityConfirm && sku && (
                <button type="button" className="lm-btn compact lm-confirm-qty" onClick={confirmQuantity}>
                  确认数量 {count} 件
                </button>
              )}
            </div>
          )}
          <Feedback error={action.error} notice={action.notice} />
          {action.notice ? (
            <Link className="lm-btn primary" to="/cart">查看购物袋 <ArrowRight size={16} /></Link>
          ) : (
            <button
              type="button"
              className="lm-btn primary"
              onClick={add}
              disabled={!sku || loading || action.busy || needsQuantityConfirm}
            >
              <ShoppingBag size={17} />{" "}
              {soldOut ? "暂时售罄" : action.busy ? "加入中…" : user ? "加入购物袋" : "登录后加入购物袋"}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
