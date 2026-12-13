import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ShoppingBag } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import { money } from "../../lib/format";
import { resolveQuickPick, withQuickPick } from "../../lib/pickRedirect";
import { ProductPhoto, productPhotoNotice } from "../../components/ProductPhoto";
import type { ProductPhotoBranch } from "../../components/ProductPhoto";
import { useStore } from "./StoreContext";
import { Feedback, Modal, Quantity, ResourceState } from "./StoreUI";
import type { QuantityControl, QuantityDraftState } from "./StoreUI";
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
 * 输入草稿在输入过程中实时同步待确认状态与按钮位置，避免点击时失焦引发的位移吃掉首次操作。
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
  const [liveQuantity, setLiveQuantity] = useState<number | null>(null);
  const [restoreNotice, setRestoreNotice] = useState("");
  const [needsQuantityConfirm, setNeedsQuantityConfirm] = useState(false);
  // 失焦提交与随后点击在同一个事件里，setState 还没生效；用 ref 记录是否仍需确认。
  const confirmGate = useRef(false);
  /** 顾客是否在待确认状态下主动改过数量；改过即视为接受调整。 */
  const quantityEdited = useRef(false);
  const setConfirm = (value: boolean) => {
    confirmGate.current = value;
    setNeedsQuantityConfirm(value);
  };
  const [selectionBlocked, setSelectionBlocked] = useState(false);
  const [restorePending, setRestorePending] = useState(Boolean(pick.restored));
  const [photoBranch, setPhotoBranch] = useState<ProductPhotoBranch | undefined>(undefined);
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
    setPhotoBranch(undefined);
  }, [product?.id, product?.spuCode, product?.coverUrl]);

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
    setLiveQuantity(null);
    setRestoreNotice(resolved.notice);
    setConfirm(resolved.needsQuantityConfirm);
    setSelectionBlocked(resolved.status === "reselect" || resolved.status === "soldout");
    setRestorePending(false);
  }, [product]);

  const sku = restorePending
    ? undefined
    : product?.skus.find((option) => option.stock > 0 && option.id === skuId) ??
      (selectionBlocked ? undefined : product?.skus.find((option) => option.stock > 0));
  const count = sku ? clampQuantity(quantity, sku.stock) : 0;
  const displayCount = sku ? clampQuantity(liveQuantity ?? count, sku.stock) : 0;
  const soldOut = Boolean(product && !product.skus.some((option) => option.stock > 0));
  const photoNote = product ? productPhotoNotice(product, sku?.specSummary, photoBranch) : null;
  const photoAlt = product
    ? photoNote
      ? `${product.title}，${photoNote.badge}${sku ? `，已选${sku.specSummary}` : ""}`
      : `${product.title} 商品图`
    : "";
  // 本地打开时商品刚好售罄也要说明原因；地址回跳的结论已经带有提示。
  const statusNotice =
    restoreNotice || (soldOut && !sku ? "该商品暂时售罄，暂时无法加入购物袋。" : "");
  const noticeWarning =
    needsQuantityConfirm || selectionBlocked || (!restoreNotice && Boolean(soldOut && !sku));

  function handleDraftChange(state: QuantityDraftState) {
    if (!state.dirty) {
      setLiveQuantity(null);
      return;
    }
    if (action.notice || action.error) action.clear();
    if (state.validValue !== undefined) {
      const next = state.validValue;
      setLiveQuantity(next);
      const changedFromInitial = next !== quantity || state.raw !== String(quantity);
      if (changedFromInitial) {
        quantityEdited.current = true;
        if (confirmGate.current) setConfirm(false);
        if (restoreNotice) setRestoreNotice("");
      }
    }
  }

  function changeQuantity(value: number) {
    quantityEdited.current = true;
    setQuantity(value);
    setLiveQuantity(null);
    if (restoreNotice) setRestoreNotice("");
    if (confirmGate.current) setConfirm(false);
    if (action.notice || action.error) action.clear();
  }

  function selectSku(option: Sku) {
    if (option.stock < 1 || action.busy) return;
    // 重复点击同一颜色保留当前数量与「待确认」状态；
    // 只有真正切换到另一件规格才回到 1 件，并清掉上一件规格的提示与确认。
    if (sku?.id !== option.id) {
      setQuantity(1);
      setLiveQuantity(null);
      setRestoreNotice("");
      setConfirm(false);
      quantityEdited.current = false;
    }
    setSkuId(option.id);
    setSelectionBlocked(false);
    action.clear();
  }

  function confirmQuantity() {
    quantityEdited.current = true;
    setConfirm(false);
    setRestoreNotice("");
    action.clear();
  }

  function add() {
    if (!sku || action.busy) return;
    // 输入框可能尚未失焦（尤其触屏）：先提交最终值，再按这个值展示与请求。
    // 提交结果明确区分未改动、有效输入与输入无效，无效时不得发出任何写请求。
    const committed = quantityControl.current?.commit();
    if (committed?.status === "invalid") {
      quantityControl.current?.focusInput?.();
      return;
    }
    const confirmed =
      !confirmGate.current || quantityEdited.current || committed?.status === "changed";
    if (!confirmed) return;
    if (confirmGate.current) {
      setConfirm(false);
      setRestoreNotice("");
    }
    const finalQuantity = clampQuantity(committed?.value ?? quantity, sku.stock);
    setQuantity(finalQuantity);
    setLiveQuantity(null);
    setConfirm(false);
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
        if (controller.signal.aborted) return false;
        throw error;
      }
      // 关闭弹窗、切换账户或打开另一件商品后，旧响应不得改动当前界面；
      // 返回 false 让调用方把这次操作当成「已忽略」，不显示成功提示也不刷新角标。
      if (!alive.current || !isSessionCurrent(generation)) return false;
      await refreshCart();
      if (!alive.current || !isSessionCurrent(generation)) return false;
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
              selected={sku?.specSummary}
              alt={photoAlt}
              onBranchChange={setPhotoBranch}
            />
            <div>
              {sku && <strong className="lm-price">{money(sku.priceCents)}</strong>}
              <p>{product.subtitle}</p>
              {photoNote && (
                <p className="quick-photo-note">
                  <span className="dtl-photo-badge">{photoNote.badge}</span>
                  <span>{photoNote.text}</span>
                </p>
              )}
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
                onDraftChange={handleDraftChange}
                onChange={changeQuantity}
              />
              <span>库存 {sku.stock} 件</span>
              <strong>合计 {money(displayCount * sku.priceCents)}</strong>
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
                  确认数量 {displayCount} 件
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
