import { ArrowRight, ShoppingBag, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, message, newSubmissionKey } from "../../lib/api";
import { money, number } from "../../lib/format";
import { ProductPhoto } from "../../components/ProductPhoto";
import { markCheckoutBegin } from "./checkoutStorage";
import { useStore } from "./StoreContext";
import { ConfirmButton, couponValue, Empty, Feedback, Quantity, ResourceState } from "./StoreUI";
import type { CartItem } from "./types";

interface CartResponse {
  items: CartItem[];
}

function patchItem(id: number, json: { quantity?: number; selected?: boolean }) {
  return api(`/cart/items/${id}`, { method: "PATCH", json });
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
  const { coupons, refreshCart, user } = useStore();
  const navigate = useNavigate();
  const [cart, setCart] = useState<Partial<CartResponse> & { error?: string }>();
  const [reading, setReading] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ itemId?: number; text: string }>();
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const noticeTimer = useRef<ReturnType<typeof globalThis.setTimeout>>(undefined);

  useEffect(
    () => () => {
      if (noticeTimer.current) globalThis.clearTimeout(noticeTimer.current);
    },
    [],
  );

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

  function flash(text: string) {
    setNotice(text);
    if (noticeTimer.current) globalThis.clearTimeout(noticeTimer.current);
    noticeTimer.current = globalThis.setTimeout(() => setNotice(""), 2600);
  }

  function retry() {
    setCart(undefined);
    setReading((value) => value + 1);
  }

  async function mutate(write: () => Promise<unknown>, itemId?: number) {
    if (lock.current || !cart?.items || cart.error) return;
    lock.current = true;
    setPending(true);
    setProblem(undefined);
    setNotice("");
    try {
      await write();
      flash("购物袋已更新");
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
  const disabled = pending || Boolean(cart.error);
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
        <Feedback error={topError} />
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

  const barDisabled = disabled || !selected.length || overLimit;
  const barNote = overLimit
    ? "单笔订单最多 100 个商品条目，请分开结算。"
    : pending
      ? "正在更新购物袋…"
      : cart.error
        ? "购物袋刷新失败，请重新读取后再结算。"
        : selected.length
          ? ""
          : "请先勾选要结算的商品。";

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

  function goCheckout() {
    if (!selected.length) return;
    const submission = newSubmissionKey();
    markCheckoutBegin(submission, user?.id);
    // 结算范围按本次实际勾选的可购条目确定，结算页据此核对，不会带上未勾选的商品。
    const params = new URLSearchParams({ submission });
    params.set("items", selected.map((item) => item.id).join(","));
    navigate("/checkout?" + params.toString());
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
                <li key={item.id} className={item.available ? "bag-item" : "bag-item is-unavailable"}>
                  <label className="bag-check">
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

                  <Link
                    className="bag-thumb"
                    to={`/products/${item.productId}`}
                    tabIndex={-1}
                    aria-hidden="true"
                  >
                    <ProductPhoto product={{ coverUrl: item.coverUrl }} eager={index < 4} />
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
            onClick={goCheckout}
          >
            {pending ? "正在更新…" : "去结算"}
            {!pending && <ArrowRight size={16} aria-hidden="true" />}
          </button>

          {!selected.length ? (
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
            onClick={goCheckout}
          >
            {pending ? "正在更新…" : "去结算"}
          </button>
        </div>
        {barNote && (
          <p className="bag-bar-note" role="status">
            {barNote}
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
