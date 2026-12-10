import { ArrowRight, ShoppingBag, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, message } from "../../lib/api";
import { money, number } from "../../lib/format";
import { useStore } from "./StoreContext";
import { ConfirmButton, couponValue, Empty, Feedback, ProductImage, Quantity, ResourceState } from "./StoreUI";
import type { CartItem } from "./types";
import "../../styles/store-checkout.css";

interface CartResponse { items: CartItem[] }

export function CartPage() {
  const { loading, user, loginHref } = useStore();
  return <div className="store-container store-page store-commerce">
    <h1>购物车</h1>
    {loading ? <ResourceState loading /> : user ? <CartContents key={user.id} /> :
      <Empty title="请先登录查看购物车">
        <p>登录后可查看已加入的商品，选择要购买的商品并结算。</p>
        <Link className="store-button primary" to={loginHref}>去登录</Link>
      </Empty>}
  </div>;
}

function patchItem(id: number, json: { quantity?: number; selected?: boolean }) {
  return api(`/cart/items/${id}`, { method: "PATCH", json });
}

function CartContents() {
  const { coupons, refreshCart } = useStore();
  const [cart, setCart] = useState<(Partial<CartResponse> & { error?: string })>();
  const [reading, setReading] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ itemId?: number; text: string }>();
  const lock = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api<CartResponse>("/cart", { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setCart(data); },
      (reason) => { if (!controller.signal.aborted) setCart({ error: message(reason) }); },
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
    // Re-read only after every write has settled, even if part of a batch failed.
    const [updated] = await Promise.allSettled([api<CartResponse>("/cart"), refreshCart()]);
    setCart(updated.status === "fulfilled" ? updated.value : { items: cart.items, error: message(updated.reason) });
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
  const topError = problem && !items.some((item) => item.id === problem.itemId) ? problem.text : undefined;

  if (!items.length) return <>
    <Feedback error={topError} />
    <Empty title="购物车还是空的">
      <p>去挑选喜欢的商品，再回到这里一起结算。</p>
      <Link className="store-button primary" to="/products"><ShoppingBag size={16} aria-hidden /> 去选购</Link>
    </Empty>
  </>;

  function selectAll(next: boolean) {
    void mutate(async () => {
      const results = await Promise.allSettled(available.filter((item) => item.selected !== next).map((item) =>
        patchItem(item.id, { selected: next }),
      ));
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    });
  }

  return <>
    <Feedback error={topError} />
    {cart?.error && <ResourceState error={cart.error} retry={retry} />}
    <div className="store-commerce-grid">
      <section className="store-panel store-cart-list" aria-label="购物车商品列表">
        <div className="store-cart-toolbar">
          <label className="store-commerce-check">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(input) => { if (input) input.indeterminate = selected.length > 0 && !allSelected; }}
              disabled={disabled || !available.length}
              onChange={(event) => selectAll(event.target.checked)}
            />
            全选<span className="store-muted">（仅可购商品）</span>
          </label>
          <ConfirmButton
            title="清空购物车？"
            description="购物车内的全部商品都将移除。"
            onConfirm={() => mutate(() => api("/cart", { method: "DELETE" }))}
            disabled={disabled}
          >清空购物车</ConfirmButton>
        </div>
        <div className="store-cart-columns" aria-hidden="true">
          <span>商品</span><span>单价</span><span>数量</span><span>小计</span><span>操作</span>
        </div>
        <ul className="store-commerce-list">
          {items.map((item) => {
            const max = Math.min(item.stock, 999);
            const canAdjust = max > 0 && (item.available || item.quantity > max);
            const description = `${item.title} · ${item.specSummary}`;
            return <li key={item.id} className={`store-cart-item${item.available ? "" : " unavailable"}`}>
              <div className="store-cart-product">
                <label className="store-commerce-check">
                  <input
                    type="checkbox"
                    aria-label={`选择 ${description}`}
                    checked={item.available && item.selected}
                    disabled={disabled || !item.available}
                    onChange={(event) => { void mutate(() => patchItem(item.id, { selected: event.target.checked }), item.id); }}
                  />
                </label>
                <Link className="store-commerce-product" to={`/products/${item.productId}`}>
                  <ProductImage src={item.coverUrl} alt="" className="store-commerce-image" />
                  <span><strong>{item.title}</strong><small>{item.specSummary}</small></span>
                </Link>
              </div>
              <span className="store-cart-unit"><span>单价 </span>{money(item.priceCents)}</span>
              <div className="store-cart-quantity">
                <Quantity
                  value={item.quantity}
                  max={Math.max(1, max)}
                  label={`${description} 的数量`}
                  disabled={disabled || !canAdjust}
                  onChange={(quantity) => {
                    const nextQuantity = Math.min(quantity, max);
                    if (nextQuantity < 1 || nextQuantity === item.quantity) return;
                    void mutate(() => patchItem(item.id, { quantity: nextQuantity, selected: item.available ? undefined : false }), item.id);
                  }}
                />
              </div>
              <strong className="store-cart-subtotal"><span>小计 </span>{money(item.priceCents * item.quantity)}</strong>
              <button
                className="store-cart-remove"
                type="button"
                title="删除商品"
                aria-label={`删除 ${description}`}
                disabled={disabled}
                onClick={() => { void mutate(() => api(`/cart/items/${item.id}`, { method: "DELETE" }), item.id); }}
              ><Trash2 size={17} aria-hidden /></button>
              {!item.available && <div className="store-cart-issue">
                <TriangleAlert size={15} aria-hidden />
                <span>库存不足或已下架，请调整数量或删除。</span>
              </div>}
              {problem?.itemId === item.id && <div className="store-cart-item-error"><Feedback error={problem.text} /></div>}
            </li>;
          })}
        </ul>
      </section>
      <aside className="store-panel store-commerce-summary" aria-labelledby="cart-summary-title" aria-busy={pending}>
        <h2 id="cart-summary-title">购物车合计</h2>
        <dl className="store-commerce-costs">
          <div><dt>已选商品</dt><dd>{number(itemCount)} 件</dd></div>
          <div><dt>运费 <small>免运费</small></dt><dd>{money(0)}</dd></div>
          <div className="store-commerce-total"><dt>商品小计</dt><dd className="store-price">{money(subtotal)}</dd></div>
        </dl>
        {coupon && <div className="store-cart-coupon">
          <b>{couponValue(coupon)}</b>
          <span>{itemCount && subtotal >= coupon.minOrderCents ? "已达使用门槛，可在结算时选用" :
            coupon.minOrderCents ? `满 ${money(coupon.minOrderCents)} 可用` : "无金额门槛，可在结算时选用"}</span>
        </div>}
        {overLimit && <Feedback error="单笔订单最多选购 100 个商品条目，请分开结算。" />}
        {disabled || !selected.length || overLimit ?
          <button className="store-button primary store-commerce-cta" type="button" disabled>{pending ? "正在更新…" : "去结算"}</button> :
          <Link className="store-button primary store-commerce-cta" to="/checkout">去结算 <ArrowRight size={17} aria-hidden /></Link>}
        {!selected.length && <p className="store-commerce-caption">请勾选要结算的商品。</p>}
      </aside>
    </div>
  </>;
}
