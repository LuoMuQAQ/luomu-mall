import { ArrowRight, ShoppingBag, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, message, newSubmissionKey } from "../../lib/api";
import { money, number } from "../../lib/format";
import { markCheckoutBegin } from "./checkoutStorage";
import { useStore } from "./StoreContext";
import {
  ConfirmButton,
  couponValue,
  Empty,
  Feedback,
  ProductImage,
  Quantity,
  ResourceState,
} from "./StoreUI";
import type { CartItem } from "./types";

interface CartResponse {
  items: CartItem[];
}

function patchItem(id: number, json: { quantity?: number; selected?: boolean }) {
  return api(`/cart/items/${id}`, { method: "PATCH", json });
}

function CartContents() {
  const { coupons, refreshCart, user } = useStore();
  const navigate = useNavigate();
  const [cart, setCart] = useState<Partial<CartResponse> & { error?: string }>();
  const [reading, setReading] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ itemId?: number; text: string }>();
  const lock = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api<CartResponse>("/cart", { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setCart(data);
      },
      (reason) => {
        if (!controller.signal.aborted) setCart({ error: message(reason) });
      },
    );
    return () => controller.abort();
  }, [reading]);

  function retry() {
    setCart(undefined);
    setReading((value) => value + 1);
  }

  async function mutate(write: () => Promise<unknown>, itemId?: number) {
    if (lock.current || !cart?.items || cart.error) return;
    lock.current = true;
    setPending(true);
    setProblem(undefined);
    try {
      await write();
    } catch (reason) {
      setProblem({ itemId, text: message(reason) });
    }
    const [updated] = await Promise.allSettled([api<CartResponse>("/cart"), refreshCart()]);
    setCart(
      updated.status === "fulfilled"
        ? updated.value
        : { items: cart.items, error: message(updated.reason) },
    );
    lock.current = false;
    setPending(false);
  }

  if (!cart?.items && !pending) {
    return <ResourceState loading={!cart} error={cart?.error} retry={retry} />;
  }

  const items = cart?.items ?? [];
  const available = items.filter((item) => item.available);
  const selected = available.filter((item) => item.selected);
  const allSelected = available.length > 0 && selected.length === available.length;
  const itemCount = selected.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = selected.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
  const disabled = pending || Boolean(cart?.error);
  const overLimit = selected.length > 100;
  const coupon = coupons.find((entry) => entry.minOrderCents <= subtotal) ?? coupons[0];
  const topError =
    problem && !items.some((item) => item.id === problem.itemId) ? problem.text : undefined;

  if (!items.length) {
    return (
      <>
        <Feedback error={topError} />
        <Empty title="购物车还是空的">
          <p>去挑选适合日常使用的器物，再回到这里一起结算。</p>
          <Link className="lm-btn primary" to="/products">
            <ShoppingBag size={16} aria-hidden="true" /> 去逛商品
          </Link>
        </Empty>
      </>
    );
  }

  function selectAll(next: boolean) {
    void mutate(async () => {
      const results = await Promise.allSettled(
        available
          .filter((item) => item.selected !== next)
          .map((item) => patchItem(item.id, { selected: next })),
      );
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    });
  }

  return (
    <>
      <Feedback error={topError} />
      {cart?.error && <ResourceState error={cart.error} retry={retry} />}
      <div className="lm-commerce-grid">
        <section className="lm-surface lm-cart-box" aria-label="购物车商品列表">
          <div className="lm-cart-toolbar">
            <label className="lm-check-row">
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
                全选 <small className="lm-muted">（仅可购商品）</small>
              </span>
            </label>
            <ConfirmButton
              title="清空购物车？"
              description="购物车内的全部商品都将被移除。"
              onConfirm={() => mutate(() => api("/cart", { method: "DELETE" }))}
              disabled={disabled}
            >
              清空购物车
            </ConfirmButton>
          </div>

          <div className="lm-cart-cols" aria-hidden="true">
            <span>商品</span>
            <span>单价</span>
            <span>数量</span>
            <span>小计</span>
            <span>操作</span>
          </div>

          <ul className="lm-cart-list">
            {items.map((item) => {
              const max = Math.min(item.stock, 999);
              const canAdjust = max > 0 && (item.available || item.quantity > max);
              const label = `${item.title} · ${item.specSummary}`;
              return (
                <li key={item.id} className={item.available ? "lm-cart-item" : "lm-cart-item unavailable"}>
                  <div className="lm-cart-prod-cell">
                    <label className="lm-check-row">
                      <input
                        type="checkbox"
                        aria-label={`选择 ${label}`}
                        checked={item.available && item.selected}
                        disabled={disabled || !item.available}
                        onChange={(event) =>
                          void mutate(
                            () => patchItem(item.id, { selected: event.target.checked }),
                            item.id,
                          )
                        }
                      />
                    </label>
                    <Link className="lm-line-prod" to={`/products/${item.productId}`}>
                      <span className="lm-thumb-box">
                        <ProductImage src={item.coverUrl} alt="" />
                      </span>
                      <span className="lm-line-prod-copy">
                        <strong>{item.title}</strong>
                        <small>{item.specSummary}</small>
                      </span>
                    </Link>
                  </div>

                  <span className="lm-cart-unit">
                    <small>单价 </small>
                    {money(item.priceCents)}
                  </span>

                  <div className="lm-cart-qty">
                    <Quantity
                      value={item.quantity}
                      max={Math.max(1, max)}
                      label={`${label} 的数量`}
                      disabled={disabled || !canAdjust}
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
                        );
                      }}
                    />
                  </div>

                  <strong className="lm-cart-sub">
                    <small>小计 </small>
                    {money(item.priceCents * item.quantity)}
                  </strong>

                  <button
                    className="lm-cart-del"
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

                  {!item.available && (
                    <div className="lm-cart-issue">
                      <TriangleAlert size={15} aria-hidden="true" />
                      <span>库存不足或已下架，请调整数量或删除。</span>
                    </div>
                  )}
                  {problem?.itemId === item.id && (
                    <div className="lm-cart-err">
                      <Feedback error={problem.text} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <aside className="lm-summary-card" aria-labelledby="cart-summary-title" aria-busy={pending}>
          <h2 id="cart-summary-title">购物车合计</h2>
          <dl className="lm-cost-list">
            <div>
              <dt>已选商品</dt>
              <dd>{number(itemCount)} 件</dd>
            </div>
            <div>
              <dt>
                运费 <small>全场免运费</small>
              </dt>
              <dd>{money(0)}</dd>
            </div>
            <div className="lm-cost-total">
              <dt>商品小计</dt>
              <dd className="lm-price">{money(subtotal)}</dd>
            </div>
          </dl>

          {coupon && (
            <div className="lm-cart-promo">
              <strong>{couponValue(coupon)}</strong>
              <span>
                {itemCount > 0 && subtotal >= coupon.minOrderCents
                  ? "已达使用门槛，可在结算时选用"
                  : coupon.minOrderCents
                    ? `满 ${money(coupon.minOrderCents)} 可用`
                    : "无金额门槛，可在结算时选用"}
              </span>
            </div>
          )}

          {overLimit && <Feedback error="单笔订单最多选购 100 个商品条目，请分开结算。" />}

          {disabled || !selected.length || overLimit ? (
            <button className="lm-btn primary lm-btn-full" type="button" disabled>
              {pending ? "正在更新…" : "去结算"}
            </button>
          ) : (
            <button
              className="lm-btn primary lm-btn-full"
              type="button"
              onClick={() => {
                const submission = newSubmissionKey();
                markCheckoutBegin(submission, user?.id);
                navigate("/checkout?submission=" + encodeURIComponent(submission));
              }}
            >
              去结算 <ArrowRight size={16} aria-hidden="true" />
            </button>
          )}
          {!selected.length && <p className="lm-summary-note">请勾选要结算的商品。</p>}
        </aside>
      </div>
    </>
  );
}

export function CartPage() {
  const { loading, user, loginHref } = useStore();
  return (
    <div className="lm-container lm-page lm-commerce">
      <header className="lm-page-head">
        <div>
          <h1>购物车</h1>
        </div>
      </header>
      {loading ? (
        <ResourceState loading />
      ) : user ? (
        <CartContents key={user.id} />
      ) : (
        <Empty title="请先登录查看购物车">
          <p>登录后可查看已加入的商品，勾选并前往结算。</p>
          <Link className="lm-btn primary" to={loginHref}>
            去登录
          </Link>
        </Empty>
      )}
    </div>
  );
}
