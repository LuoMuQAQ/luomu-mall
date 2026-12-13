import { ArrowRight, ShoppingBag, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, message, newSubmissionKey } from "../../lib/api";
import { money, number } from "../../lib/format";
import { ProductPhoto } from "../../components/ProductPhoto";
import { markCheckoutBegin } from "./checkoutStorage";
import { useStore } from "./StoreContext";
import { ConfirmButton, couponValue, Empty, Feedback, Quantity, ResourceState } from "./StoreUI";
import type { QuantityControl, QuantityDraftState, QuantityInvalidInfo } from "./StoreUI";
import type { CartItem } from "./types";

interface CartResponse {
  items: CartItem[];
}

interface MutateOutcome {
  ok: boolean;
  cart?: CartResponse;
  errorText?: string;
}

function patchItem(id: number, json: { quantity?: number; selected?: boolean }) {
  return api(`/cart/items/${id}`, { method: "PATCH", json });
}

function itemLimit(item: Pick<CartItem, "stock">) {
  return Math.max(0, Math.min(item.stock, 999));
}

function isVerifiedCartItem(item: CartItem): boolean {
  const limit = itemLimit(item);
  return (
    Number.isSafeInteger(item.id) &&
    item.id > 0 &&
    Number.isSafeInteger(item.productId) &&
    item.productId > 0 &&
    Number.isSafeInteger(item.skuId) &&
    item.skuId > 0 &&
    item.available &&
    item.selected &&
    limit > 0 &&
    Number.isSafeInteger(item.quantity) &&
    item.quantity >= 1 &&
    item.quantity <= limit &&
    Number.isSafeInteger(item.priceCents) &&
    item.priceCents >= 0
  );
}

/**
 * 不可购原因分三种：售罄、库存不足、已下架。三者共用 available=false，
 * 但从 stock 与 quantity 的关系可以区分，不能笼统写成「暂无商品」。
 */
function itemIssue(item: CartItem) {
  if (item.available) return undefined;
  if (item.stock <= 0) {
    return {
      title: "该规格已售罄。",
      hint: "删除这件商品即可继续结算其他商品，也可以到商品页换个规格。",
    };
  }
  if (item.stock < item.quantity) {
    return {
      title: `库存不足，现在只剩 ${number(item.stock)} 件。`,
      hint: `把数量改为 ${number(item.stock)} 件，或删除这件商品。`,
    };
  }
  return {
    title: "该商品已下架。",
    hint: "下架商品无法参与结算，删除后其他商品不受影响。",
  };
}

function CartContents() {
  const { coupons, refreshCart, user, sessionGeneration, isSessionCurrent } = useStore();
  const navigate = useNavigate();
  const [cart, setCart] = useState<Partial<CartResponse> & { error?: string }>();
  const [reading, setReading] = useState(0);
  const [pending, setPending] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [review, setReview] = useState("");
  const [problem, setProblem] = useState<{ itemId?: number; text: string }>();
  const [notice, setNotice] = useState("");
  const [invalidItems, setInvalidItems] = useState<Record<number, QuantityInvalidInfo>>({});
  const lock = useRef(false);
  const alive = useRef(true);
  const sessionRef = useRef(sessionGeneration);
  sessionRef.current = sessionGeneration;
  const invalidItemsRef = useRef<Record<number, QuantityInvalidInfo>>({});
  const qtyControlsRef = useRef(new Map<number, QuantityControl>());
  const itemRowsRef = useRef(new Map<number, HTMLLIElement>());
  const quantitySave = useRef<{ id: number; quantity: number } | null>(null);
  const activeMutationRef = useRef<Promise<MutateOutcome> | null>(null);
  const noticeTimer = useRef<ReturnType<typeof globalThis.setTimeout>>(undefined);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (noticeTimer.current) globalThis.clearTimeout(noticeTimer.current);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const generation = sessionRef.current;
    api<CartResponse>("/cart", { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted && isSessionCurrent(generation)) setCart(data);
      },
      (reason) => {
        if (!controller.signal.aborted && isSessionCurrent(generation)) {
          setCart({ error: message(reason) });
        }
      },
    );
    return () => controller.abort();
  }, [reading, isSessionCurrent]);

  // 移除条目或重新加载后，清掉已消失条目的草稿与错误状态。
  const currentItemIdsKey = (cart?.items ?? []).map((item) => item.id).join(",");
  useEffect(() => {
    if (!cart?.items) return;
    const validIds = new Set(cart.items.map((item) => item.id));
    for (const key of qtyControlsRef.current.keys()) {
      if (!validIds.has(key)) qtyControlsRef.current.delete(key);
    }
    for (const key of itemRowsRef.current.keys()) {
      if (!validIds.has(key)) itemRowsRef.current.delete(key);
    }
    setInvalidItems((current) => {
      const next: Record<number, QuantityInvalidInfo> = {};
      let changed = false;
      for (const [key, value] of Object.entries(current)) {
        const id = Number(key);
        if (validIds.has(id)) next[id] = value;
        else changed = true;
      }
      if (changed) invalidItemsRef.current = next;
      return changed ? next : current;
    });
  }, [cart?.items, currentItemIdsKey]);

  function flash(text: string) {
    setNotice(text);
    if (noticeTimer.current) globalThis.clearTimeout(noticeTimer.current);
    noticeTimer.current = globalThis.setTimeout(() => setNotice(""), 2600);
  }

  function retry() {
    setReview("");
    setCart(undefined);
    setReading((value) => value + 1);
  }

  function updateItemDraft(itemId: number, state: QuantityDraftState) {
    setInvalidItems((current) => {
      const existing = current[itemId];
      let nextError: QuantityInvalidInfo | undefined = existing;
      if (state.committedInvalid) {
        nextError = state.committedInvalid;
      } else if (!state.dirty || state.liveInvalid === null) {
        nextError = undefined;
      } else if (existing && state.liveInvalid) {
        // 已经报错的输入框在改为另一个仍非法的草稿时，保持禁用并更新错误提示。
        nextError = state.liveInvalid;
      }
      if (existing === nextError) return current;
      const next = { ...current };
      if (nextError) next[itemId] = nextError;
      else delete next[itemId];
      invalidItemsRef.current = next;
      return next;
    });
  }

  function focusInvalidItem(itemId: number) {
    const row = itemRowsRef.current.get(itemId);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    row?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    qtyControlsRef.current.get(itemId)?.focusInput();
  }

  async function mutate(
    write: () => Promise<unknown>,
    itemId?: number,
    options?: { failedQuantityDraft?: string },
  ): Promise<MutateOutcome> {
    if (lock.current || !cart?.items || cart.error) {
      return { ok: false };
    }
    const generation = sessionRef.current;
    quantitySave.current = itemId !== undefined && options?.failedQuantityDraft !== undefined
      ? { id: itemId, quantity: Number(options.failedQuantityDraft) }
      : null;
    setReview("");
    lock.current = true;
    setPending(true);
    setProblem(undefined);
    setNotice("");

    const task = (async (): Promise<MutateOutcome> => {
      let writeOk = false;
      let errorText: string | undefined;
      try {
        await write();
        writeOk = true;
      } catch (reason) {
        errorText = message(reason);
      }
      const [updated] = await Promise.allSettled([api<CartResponse>("/cart"), refreshCart()]);
      if (!alive.current || !isSessionCurrent(generation)) {
        return { ok: false };
      }
      const refreshed = updated.status === "fulfilled" ? updated.value : undefined;
      if (refreshed) {
        setCart(refreshed);
      } else {
        const refreshErr = updated.status === "rejected" ? message(updated.reason) : "购物袋刷新失败。";
        setCart({ items: cart.items, error: refreshErr });
        errorText = errorText ?? refreshErr;
      }
      if (writeOk && refreshed) {
        flash("购物袋已更新");
        return { ok: true, cart: refreshed };
      }
      const finalError = errorText ?? "购物袋更新失败，请重试。";
      setProblem({ itemId, text: finalError });
      if (!writeOk && itemId !== undefined && options?.failedQuantityDraft !== undefined) {
        const refreshedItem = refreshed?.items.find((entry) => entry.id === itemId);
        const control = qtyControlsRef.current.get(itemId);
        if (control && refreshedItem) {
          const limit = itemLimit(refreshedItem);
          const attempted = Number(options.failedQuantityDraft);
          const outOfRange =
            limit > 0 && Number.isSafeInteger(attempted) && (attempted < 1 || attempted > limit)
              ? {
                  issue: "out-of-range" as const,
                  message: `数量超出可选范围。请输入 1–${limit} 之间的整数（当前库存 ${refreshedItem.stock} 件）。`,
                }
              : null;
          control.keepDraft(options.failedQuantityDraft, outOfRange);
        }
      }
      return { ok: false, cart: refreshed, errorText: finalError };
    })();

    activeMutationRef.current = task;
    try {
      return await task;
    } finally {
      if (activeMutationRef.current === task) activeMutationRef.current = null;
      quantitySave.current = null;
      lock.current = false;
      if (alive.current) setPending(false);
    }
  }

  if (!cart) {
    return (
      <p className="bag-loading" role="status">
        正在读取购物袋…
      </p>
    );
  }

  // 读取失败与「空购物袋」必须分开：失败时购物袋内容仍在账户里，只差一次重新读取。
  if (cart.error && !cart.items) {
    return (
      <section className="bag-state" aria-labelledby="bag-failed-title">
        <h2 id="bag-failed-title">购物袋暂时无法读取</h2>
        <p>这次没有拿到商品数据。购物袋里的内容仍保存在账户中，重新读取即可继续。</p>
        <Feedback error={cart.error} />
        <div className="bag-state-actions">
          <button className="lm-btn primary" type="button" disabled={pending} onClick={retry}>
            重新读取购物袋
          </button>
          <Link className="lm-btn" to="/products">
            继续挑选商品
          </Link>
        </div>
      </section>
    );
  }

  const items = cart.items ?? [];
  const available = items.filter((item) => item.available);
  const selected = available.filter((item) => item.selected);
  const allSelected = available.length > 0 && selected.length === available.length;
  const itemCount = selected.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = selected.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
  const disabled = pending || checkingOut || Boolean(cart.error);
  const overLimit = selected.length > 100;
  // 购物袋只提示当前阶段适用的优惠：优先选已达门槛的券；没有就用门槛最接近的一张，
  // 用来算出「还差多少」。未达门槛的券不展示抵扣金额，避免被当成已抵扣。
  const usableCoupon = coupons.find((entry) => entry.minOrderCents <= subtotal);
  const nearestCoupon = usableCoupon
    ? undefined
    : [...coupons]
        .filter((entry) => entry.minOrderCents > subtotal)
        .sort((left, right) => left.minOrderCents - right.minOrderCents)[0];
  const promo = usableCoupon ?? nearestCoupon;
  const promoUsable = Boolean(promo && subtotal >= promo.minOrderCents);
  const topError =
    problem && !items.some((item) => item.id === problem.itemId) ? problem.text : undefined;

  if (!items.length) {
    return (
      <>
        <Feedback error={review || topError} />
        <Empty title="购物袋还是空的">
          <p>去挑选适合日常使用的器物，加进来后可以在这里勾选、一起结算。</p>
          <div className="bag-state-actions">
            <Link className="lm-btn primary" to="/products">
              <ShoppingBag size={16} aria-hidden="true" /> 去逛商品
            </Link>
          </div>
        </Empty>
      </>
    );
  }

  const invalidSelected = selected.flatMap((item) => {
    const err = invalidItems[item.id];
    return err ? [{ item, error: err }] : [];
  });
  const firstInvalid = invalidSelected[0];
  const hasInvalidSelected = invalidSelected.length > 0;
  const hasUnresolvedSelectedError =
    hasInvalidSelected ||
    Boolean(problem && selected.some((item) => item.id === problem.itemId));
  // 失焦触发的数量保存允许结算按钮继续接收 click，统一在 goCheckout 中等待。
  // 勾选、删除等操作期间仍禁用结算，避免改变本次的商品范围。
  const effectiveBusy = (pending && !quantitySave.current) || checkingOut;
  const barDisabled =
    effectiveBusy || Boolean(cart.error) || !selected.length || overLimit || hasInvalidSelected;
  const barNote = (overLimit
    ? "单笔订单最多 100 个商品条目，请分开结算。"
    : hasInvalidSelected && firstInvalid
      ? `「${firstInvalid.item.title}」${firstInvalid.error.message}`
      : review || (pending || checkingOut
        ? "正在核对并更新购物袋…"
        : cart.error
          ? "购物袋刷新失败，请重新读取后再结算。"
          : selected.length
            ? ""
            : "请先勾选要结算的商品。"));

  function selectAll(next: boolean) {
    void mutate(async () => {
      const results = await Promise.allSettled(
        available
          .filter((item) => item.selected !== next)
          .map((item) => {
            if (next) {
              const draftState = qtyControlsRef.current.get(item.id)?.inspectDraft();
              if (draftState?.dirty && draftState.liveInvalid) {
                qtyControlsRef.current.get(item.id)?.commit();
              } else if (
                draftState?.dirty &&
                draftState.validValue !== undefined &&
                draftState.validValue !== item.quantity
              ) {
                return patchItem(item.id, { selected: true, quantity: draftState.validValue });
              }
            }
            return patchItem(item.id, { selected: next });
          }),
      );
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    });
  }

  // 在 click 前保持输入框焦点。按下后拖出或取消时不会提交草稿。
  function keepQuantityFocus(event: React.MouseEvent<HTMLButtonElement>) {
    if (document.activeElement?.matches(".bag-qty input")) event.preventDefault();
  }

  async function goCheckout() {
    if (barDisabled) return;
    const generation = sessionRef.current;
    const saving = quantitySave.current;
    const inFlight = activeMutationRef.current;

    // 先逐项校验，全部通过才开始写。失焦时输入框已恢复旧值，使用在途请求里的目标数量。
    const expected = new Map<number, CartItem>();
    for (const item of selected) {
      const control = qtyControlsRef.current.get(item.id);
      const draft = control?.inspectDraft();
      if (draft?.liveInvalid || draft?.committedInvalid || invalidItemsRef.current[item.id]) {
        control?.commit(false);
        focusInvalidItem(item.id);
        return;
      }
      const quantity = saving?.id === item.id ? saving.quantity : draft?.validValue ?? item.quantity;
      expected.set(item.id, { ...item, quantity });
    }

    setCheckingOut(true);
    setReview("");
    setNotice("");
    const current = () => alive.current && isSessionCurrent(generation);
    const changed = (text: string) => {
      setNotice("");
      setReview(text + "，请重新确认后再结算。");
    };
    try {
      let verifiedCart: CartResponse | undefined;
      if (inFlight) {
        const result = await inFlight;
        if (!current() || !result.ok || !result.cart) return;
        verifiedCart = result.cart;
      }

      for (const item of selected) {
        const wanted = expected.get(item.id)!;
        if (saving?.id === item.id || wanted.quantity === item.quantity) continue;
        const row = (verifiedCart?.items ?? items).find((entry) => entry.id === item.id);
        if (!row?.available || !row.selected || row.skuId !== wanted.skuId ||
            row.priceCents !== wanted.priceCents || wanted.quantity > itemLimit(row)) {
          return changed("购物袋商品或库存有变化");
        }
        // 校验后的草稿由这里统一保存，避免 commit 和 blur 重复 PATCH。
        qtyControlsRef.current.get(item.id)?.commit(false);
        const result = await mutate(
          () => patchItem(item.id, { quantity: wanted.quantity }),
          item.id,
          { failedQuantityDraft: String(wanted.quantity) },
        );
        if (!current() || !result.ok || !result.cart) return;
        verifiedCart = result.cart;
      }

      // 即使本页没有修改，另一标签页也可能改变购物袋。保存后已有新快照，无须再取一次。
      if (!verifiedCart) {
        verifiedCart = await api<CartResponse>("/cart");
        if (!current()) return;
        setCart(verifiedCart);
      }
      const rows = verifiedCart.items.filter((row) => row.available && row.selected);
      const byId = new Map(rows.map((row) => [row.id, row]));
      if (rows.length !== expected.size || byId.size !== expected.size) {
        return changed("已选商品有变化");
      }
      let subtotal = 0;
      for (const wanted of expected.values()) {
        const row = byId.get(wanted.id);
        if (!row || row.productId !== wanted.productId || row.skuId !== wanted.skuId ||
            row.specSummary !== wanted.specSummary || row.skuCode !== wanted.skuCode) {
          return changed("已选商品或规格有变化");
        }
        if (!isVerifiedCartItem(row)) return changed("商品库存或状态有变化");
        if (row.quantity !== wanted.quantity) {
          return changed(`「${wanted.title}」数量有变化，当前为 ${row.quantity} 件`);
        }
        if (row.priceCents !== wanted.priceCents) {
          return changed(`「${wanted.title}」单价已变为 ${money(row.priceCents)}`);
        }
        subtotal += row.priceCents * row.quantity;
      }
      if (!Number.isSafeInteger(subtotal)) return changed("商品合计异常");

      const submission = newSubmissionKey();
      markCheckoutBegin(submission, user?.id);
      const params = new URLSearchParams({ submission, items: [...expected.keys()].join(",") });
      navigate("/checkout?" + params.toString());
    } catch (reason) {
      if (current()) setReview("暂时无法核对购物袋，请重试。" + message(reason));
    } finally {
      if (current()) setCheckingOut(false);
    }
  }

  return (
    <>
      <Feedback error={topError} />
      {cart.error && (
        <div className="bag-inline-error">
          <Feedback error={cart.error} />
          <button className="lm-btn compact" type="button" disabled={pending} onClick={retry}>
            重新读取
          </button>
        </div>
      )}

      <div className="lm-commerce-grid bag-grid">
        <section
          className="bag-list-wrap"
          aria-label="购物袋商品列表"
          aria-busy={pending || Boolean(cart.error)}
        >
          <div className="bag-toolbar">
            <label className="lm-check-row bag-all">
              <input
                type="checkbox"
                checked={allSelected}
                ref={(input) => {
                  if (input) input.indeterminate = selected.length > 0 && !allSelected;
                }}
                disabled={disabled || !available.length}
                onChange={(event) => selectAll(event.target.checked)}
              />
              <span>
                全选 <small>（仅可购商品）</small>
              </span>
            </label>
            <p className="bag-toolbar-meta">
              共 {number(items.length)} 个条目 · 已选 {number(selected.length)} 个
            </p>
            <ConfirmButton
              title="清空购物袋？"
              description="购物袋内的全部商品都将被移除。"
              onConfirm={() => mutate(() => api("/cart", { method: "DELETE" }))}
              disabled={disabled}
            >
              清空购物袋
            </ConfirmButton>
          </div>

          {(pending || notice) && (
            <p className="bag-status" role="status">
              {pending ? "正在更新购物袋…" : notice}
            </p>
          )}

          <div className="bag-cols" aria-hidden="true">
            <span>商品</span>
            <span>单价</span>
            <span>数量</span>
            <span>小计</span>
            <span>操作</span>
          </div>

          <ul className="bag-list">
            {items.map((item, index) => {
              const max = Math.min(item.stock, 999);
              const canAdjust = max > 0 && (item.available || item.quantity > max);
              const label = `${item.title} · ${item.specSummary}`;
              const issue = itemIssue(item);
              return (
                <li
                  key={item.id}
                  ref={(node) => {
                    if (node) itemRowsRef.current.set(item.id, node);
                    else itemRowsRef.current.delete(item.id);
                  }}
                  className={item.available ? "bag-item" : "bag-item is-unavailable"}
                >
                  <label className="bag-check">
                    <input
                      type="checkbox"
                      aria-label={`选择 ${label}`}
                      checked={item.available && item.selected}
                      disabled={disabled || !item.available}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        const draftState = qtyControlsRef.current.get(item.id)?.inspectDraft();
                        if (checked && draftState?.dirty && draftState.liveInvalid) {
                          // 未勾选时忽略它的无效草稿；重新勾选时立刻复核并标出错误，只同步勾选状态。
                          qtyControlsRef.current.get(item.id)?.commit();
                          void mutate(() => patchItem(item.id, { selected: true }), item.id);
                          return;
                        }
                        if (
                          checked &&
                          draftState?.dirty &&
                          draftState.validValue !== undefined &&
                          draftState.validValue !== item.quantity
                        ) {
                          const targetQty = draftState.validValue;
                          void mutate(
                            () => patchItem(item.id, { selected: true, quantity: targetQty }),
                            item.id,
                            { failedQuantityDraft: String(targetQty) },
                          );
                          return;
                        }
                        void mutate(() => patchItem(item.id, { selected: checked }), item.id);
                      }}
                    />
                  </label>

                  <Link
                    className="bag-thumb"
                    to={`/products/${item.productId}`}
                    tabIndex={-1}
                    aria-hidden="true"
                  >
                    <ProductPhoto product={{ coverUrl: item.coverUrl }} selected={item.specSummary} eager={index < 4} />
                  </Link>

                  <div className="bag-copy">
                    <Link className="bag-name" to={`/products/${item.productId}`}>
                      {item.title}
                    </Link>
                    <p className="bag-spec">
                      <span className="bag-spec-label">规格</span> {item.specSummary}
                      <span className="bag-inline-price">单价 {money(item.priceCents)}</span>
                    </p>
                    {issue && (
                      <p className="bag-issue">
                        <TriangleAlert size={14} aria-hidden="true" />
                        <span>
                          <strong>{issue.title}</strong>
                          {issue.hint}
                        </span>
                      </p>
                    )}
                    {!issue && item.quantity >= item.stock && (
                      <p className="bag-limit">已达当前可购上限（{number(item.stock)} 件）。</p>
                    )}
                  </div>

                  <span className="bag-unit">
                    <span className="bag-label">单价</span>
                    {money(item.priceCents)}
                  </span>

                  <div className="bag-qty">
                    <span className="bag-label">数量</span>
                    <Quantity
                      value={item.quantity}
                      max={Math.max(1, max)}
                      label={`${label} 的数量`}
                      disabled={disabled || !canAdjust}
                      controlRef={(control) => {
                        if (control) qtyControlsRef.current.set(item.id, control);
                        else qtyControlsRef.current.delete(item.id);
                      }}
                      onDraftChange={(state) => updateItemDraft(item.id, state)}
                      onChange={(quantity) => {
                        const nextQuantity = Math.min(quantity, max);
                        if (nextQuantity < 1 || nextQuantity === item.quantity) return;
                        void mutate(
                          () =>
                            patchItem(item.id, {
                              quantity: nextQuantity,
                              selected: item.available ? undefined : false,
                            }),
                          item.id,
                          { failedQuantityDraft: String(nextQuantity) },
                        );
                      }}
                    />
                  </div>

                  <strong className="bag-sub">
                    <span className="bag-label">小计</span>
                    {money(item.priceCents * item.quantity)}
                  </strong>

                  <button
                    className="bag-del"
                    type="button"
                    title="删除商品"
                    aria-label={`删除 ${label}`}
                    disabled={disabled}
                    onClick={() =>
                      void mutate(() => api(`/cart/items/${item.id}`, { method: "DELETE" }), item.id)
                    }
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>

                  {problem?.itemId === item.id && (
                    <div className="bag-item-error">
                      <Feedback error={problem.text} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <aside className="bag-summary" aria-labelledby="bag-summary-title" aria-busy={pending}>
          <h2 id="bag-summary-title">费用汇总</h2>

          <dl className="bag-cost">
            <div>
              <dt>已选商品</dt>
              <dd>{number(itemCount)} 件</dd>
            </div>
            <div>
              <dt>商品小计</dt>
              <dd>{money(subtotal)}</dd>
            </div>
            <div>
              <dt>运费</dt>
              <dd>
                {money(0)}
                <small>全场免运费</small>
              </dd>
            </div>
            <div className="bag-cost-total">
              <dt>商品合计</dt>
              <dd className="lm-price">
                <span className="lm-sr-only">商品合计 </span>
                {money(subtotal)}
                <small>未含优惠</small>
              </dd>
            </div>
          </dl>

          {promo && (
            <div className="bag-promo">
              <p className="bag-promo-head">
                <span className="bag-promo-tag">{promoUsable ? "结算可用" : "未达门槛"}</span>
                <strong>
                  {promoUsable ? couponValue(promo) : `满 ${money(promo.minOrderCents)} 可用`}
                </strong>
              </p>
              <p className="bag-promo-note">
                {!promoUsable && (
                  <strong className="bag-promo-gap">
                    还差 {money(promo.minOrderCents - subtotal)}
                  </strong>
                )}
                结算时可选，未计入当前金额。
              </p>
            </div>
          )}

          {overLimit && <Feedback error="单笔订单最多选购 100 个商品条目，请分两次结算。" />}

          <button
            className="lm-btn primary bag-submit"
            type="button"
            disabled={barDisabled}
            onMouseDown={keepQuantityFocus}
            onClick={() => void goCheckout()}
          >
            {pending || checkingOut ? "正在更新…" : "去结算"}
            {!(pending || checkingOut) && <ArrowRight size={16} aria-hidden="true" />}
          </button>

          {hasInvalidSelected && firstInvalid ? (
            <p className="bag-summary-note is-error" role="alert">
              <span>
                「{firstInvalid.item.title}」{firstInvalid.error.message}
              </span>{" "}
              <button
                type="button"
                className="lm-text-btn bag-locate-invalid"
                onClick={() => focusInvalidItem(firstInvalid.item.id)}
              >
                定位到输入框
              </button>
            </p>
          ) : review ? (
            <p className="bag-summary-note is-error" role="alert">{review}</p>
          ) : hasUnresolvedSelectedError && problem ? (
            <p className="bag-summary-note is-error" role="alert">
              {problem.text}
            </p>
          ) : !selected.length ? (
            <p className="bag-summary-note">请勾选要结算的商品。</p>
          ) : (
            <p className="bag-summary-note">下一步填写收货地址，并核对最终金额。</p>
          )}
        </aside>
      </div>

      <div className="bag-bar" aria-label="购物袋金额与结算">
        <div className="bag-bar-row">
          <div className="bag-bar-sum">
            <span>
              已选 <strong>{number(itemCount)}</strong> 件
            </span>
            <strong className="lm-price" aria-live="polite" aria-atomic="true">
              <span className="lm-sr-only">商品合计 </span>
              {money(subtotal)}
            </strong>
          </div>
          <button
            className="lm-btn primary bag-bar-submit"
            type="button"
            disabled={barDisabled}
            onMouseDown={keepQuantityFocus}
            onClick={() => void goCheckout()}
          >
            {pending || checkingOut ? "正在更新…" : "去结算"}
          </button>
        </div>
        {barNote && (
          <p
            className={review || hasInvalidSelected ? "bag-bar-note is-error" : "bag-bar-note"}
            role={review || hasInvalidSelected ? "alert" : "status"}
          >
            <span>{barNote}</span>
            {hasInvalidSelected && firstInvalid && (
              <>
                {" "}
                <button
                  type="button"
                  className="lm-text-btn bag-locate-invalid"
                  onClick={() => focusInvalidItem(firstInvalid.item.id)}
                >
                  定位
                </button>
              </>
            )}
          </p>
        )}
      </div>
    </>
  );
}

export function CartPage() {
  const { loading, user, loginHref } = useStore();
  return (
    <div className="lm-container lm-page lm-commerce bag-page">
      <header className="lm-page-head bag-head">
        <div>
          <h1>购物袋</h1>
        </div>
      </header>
      {loading ? (
        <ResourceState loading />
      ) : user ? (
        <CartContents key={user.id} />
      ) : (
        <Empty title="登录后查看购物袋">
          <p>登录后会显示已加入的商品，勾选后可以一起结算。</p>
          <div className="bag-state-actions">
            <Link className="lm-btn primary" to={loginHref}>
              去登录
            </Link>
          </div>
        </Empty>
      )}
    </div>
  );
}
