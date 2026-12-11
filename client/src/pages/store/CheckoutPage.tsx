import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, message, useResource } from "../../lib/api";
import { date, memberDiscount, memberTier, money, number } from "../../lib/format";
import { AddressForm } from "./AddressForm";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, ProductImage, ResourceState } from "./StoreUI";
import type { Address, CartItem, Coupon, MemberTier } from "./types";

type CheckoutMode =
  | { kind: "cart"; requested?: number[] }
  | { kind: "direct"; skuId: number; quantity: number };

type QuoteRequest =
  | { kind: "cart"; cartItemIds: number[]; addressId: number; couponCode?: string }
  | { kind: "direct"; skuId: number; quantity: number; addressId: number; couponCode?: string };

interface Quote {
  subtotalCents: number;
  couponDiscountCents: number;
  memberDiscountCents: number;
  shippingFeeCents: number;
  payableAmountCents: number;
  memberTier: MemberTier;
  items: (Pick<CartItem, "productId" | "title" | "coverUrl" | "specSummary" | "priceCents" | "quantity"> & {
    cartItemId: number | null;
    skuId: number;
    subtotalCents: number;
  })[];
}

type QuoteResult = { data: Quote; error?: never } | { data?: never; error: unknown };
interface QuoteState {
  request: QuoteRequest;
  result: QuoteResult;
  lastSubtotal?: { itemsKey: string; cents: number };
}

function parsePositiveInt(raw: string | null, max = Number.MAX_SAFE_INTEGER): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value <= max ? value : null;
}

function parseItems(items: string) {
  const values = items.split(",");
  if (values.length > 100 || values.some((value) => !/^\d+$/.test(value))) return null;
  const ids = values.map(Number);
  return ids.some((value) => !Number.isSafeInteger(value) || value < 1) ||
    new Set(ids).size !== ids.length
    ? null
    : ids;
}

function percentageOf(cents: number, percent: number) {
  return Math.floor(cents / 100) * percent + Math.floor(((cents % 100) * percent) / 100);
}

function couponSavingCents(subtotalCents: number, coupon: Coupon): number {
  if (subtotalCents < coupon.minOrderCents) return 0;
  const raw =
    coupon.discountType === "PERCENT"
      ? percentageOf(subtotalCents, coupon.discountValue)
      : coupon.discountValue;
  return Math.min(raw, coupon.maxDiscountCents ?? subtotalCents, subtotalCents);
}

function CheckoutContents({ mode }: { mode: CheckoutMode }) {
  const { coupons, refreshCart } = useStore();
  const navigate = useNavigate();
  const isDirect = mode.kind === "direct";
  const cart = useResource<{ items: CartItem[] }>(isDirect ? null : "/cart");
  const addresses = useResource<Address[]>("/addresses", { keepPreviousData: true });
  const [addressChoice, setAddressChoice] = useState<number>();
  const [pendingAddresses, setPendingAddresses] = useState<Address[]>([]);
  const [addingAddress, setAddingAddress] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [code, setCode] = useState("");
  const [draft, setDraft] = useState("");
  const [remark, setRemark] = useState("");
  const [quote, setQuote] = useState<QuoteState>();
  const [revision, revise] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [submitError, setSubmitError] = useState<{ request: QuoteRequest; error: unknown }>();
  const submitting = useRef(false);
  const quoteSeq = useRef(0);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const cartItemIds = useMemo(() => {
    if (mode.kind !== "cart") return undefined;
    if (!cart.data) return undefined;
    const eligible = cart.data.items
      .filter((item) => item.available && item.selected)
      .map((item) => item.id);
    if (!mode.requested) return eligible;
    const availableIds = new Set(eligible);
    return mode.requested.every((id) => availableIds.has(id)) ? mode.requested : null;
  }, [cart.data, mode]);

  const itemsKey = useMemo(() => {
    if (mode.kind === "direct") return `direct:${mode.skuId}:${mode.quantity}`;
    if (!cartItemIds || !cartItemIds.length || cartItemIds.length > 100) return undefined;
    return `cart:${cartItemIds.join(",")}`;
  }, [cartItemIds, mode]);

  useEffect(() => {
    if (addresses.loading || addresses.refreshing || addresses.error || !addresses.data) return;
    if (pendingAddresses.length === 0) return;
    const serverIds = new Set(addresses.data.map((item) => item.id));
    setPendingAddresses((current) => current.filter((item) => !serverIds.has(item.id)));
  }, [addresses.loading, addresses.refreshing, addresses.error, addresses.data, pendingAddresses.length]);

  const addressList = useMemo(() => {
    if (!addresses.data && pendingAddresses.length === 0) return undefined;
    const serverList = addresses.data ?? [];
    const pendingMap = new Map(pendingAddresses.map((item) => [item.id, item]));
    const hasPendingDefault = pendingAddresses.some((item) => Boolean(item.isDefault));
    const merged = serverList.map((item) => {
      const override = pendingMap.get(item.id);
      if (override) return override;
      return hasPendingDefault ? { ...item, isDefault: 0 } : item;
    });
    const extras = pendingAddresses.filter((item) => !serverList.some((s) => s.id === item.id));
    return [
      ...extras.filter((item) => Boolean(item.isDefault)),
      ...merged,
      ...extras.filter((item) => !item.isDefault),
    ];
  }, [addresses.data, pendingAddresses]);

  const selectedAddress =
    addressChoice !== undefined
      ? addressList?.find((address) => address.id === addressChoice)
      : addressList?.find((address) => address.isDefault) ?? addressList?.[0];
  const addressId = selectedAddress?.id;

  const request = useMemo<QuoteRequest | null>(() => {
    if (!itemsKey || !addressId) return null;
    const common = { addressId, couponCode: code || undefined };
    if (mode.kind === "direct") {
      return { kind: "direct", skuId: mode.skuId, quantity: mode.quantity, ...common };
    }
    if (!cartItemIds?.length || cartItemIds.length > 100) return null;
    return { kind: "cart", cartItemIds, ...common };
  }, [addressId, cartItemIds, code, itemsKey, mode, revision]);

  useEffect(() => {
    const seq = ++quoteSeq.current;
    if (!request) return;
    setSubmitError(undefined);
    const controller = new AbortController();
    const payload =
      request.kind === "direct"
        ? {
            skuId: request.skuId,
            quantity: request.quantity,
            addressId: request.addressId,
            couponCode: request.couponCode,
          }
        : {
            cartItemIds: request.cartItemIds,
            addressId: request.addressId,
            couponCode: request.couponCode,
          };
    api<Quote>("/orders/preview", {
      method: "POST",
      json: payload,
      signal: controller.signal,
    }).then(
      (data) => {
        if (controller.signal.aborted || quoteSeq.current !== seq) return;
        setQuote({
          request,
          result: { data },
          lastSubtotal: { itemsKey: itemsKey!, cents: data.subtotalCents },
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted || quoteSeq.current !== seq) return;
        setQuote((previous) => ({
          request,
          result: { error },
          lastSubtotal: previous?.lastSubtotal,
        }));
      },
    );
    return () => controller.abort();
  }, [itemsKey, request]);

  const current = quote?.request === request ? quote.result : undefined;
  const issue = submitError?.request === request ? submitError.error : current?.error;
  const preview = issue ? undefined : current?.data;
  const addressPending = addresses.loading || addresses.refreshing;
  const addressError = addresses.error;
  const waiting = Boolean(request && !current);
  const unapplied = draft.trim() !== code;
  const displayQuote = !addressPending && !addressError && !unapplied ? preview : undefined;
  const subtotal =
    quote?.lastSubtotal && quote.lastSubtotal.itemsKey === itemsKey
      ? quote.lastSubtotal.cents
      : undefined;
  const issueCode = issue instanceof ApiError ? issue.code : undefined;
  const ready = Boolean(
    displayQuote && !placing && !addingAddress && !unapplied && !addressPending && !addressError,
  );

  const statusReason = addressError
    ? `收货地址刷新失败：${addressError}`
    : issue
      ? message(issue)
      : addressPending && waiting
        ? "正在同步收货地址并试算…"
        : addressPending
          ? "正在同步收货地址…"
          : waiting
            ? "正在重新试算订单金额…"
            : !addressId
              ? "请先选择或新增收货地址。"
              : unapplied
                ? "请先点击「使用」或「清除」输入的优惠码。"
                : undefined;

  function applyCode(value: string) {
    const next = value.trim();
    setDraft(next);
    setCode(next);
  }

  function retryQuote() {
    if (!isDirect && (issueCode === "CART_CHANGED" || issueCode === "STOCK_INSUFFICIENT")) {
      cart.reload();
    } else if (issueCode === "ADDRESS_NOT_FOUND") {
      addresses.reload();
    } else {
      revise((value) => value + 1);
    }
  }

  async function submit() {
    if (!request || !ready || submitting.current) return;
    submitting.current = true;
    setPlacing(true);
    const payload =
      request.kind === "direct"
        ? {
            skuId: request.skuId,
            quantity: request.quantity,
            addressId: request.addressId,
            couponCode: request.couponCode,
            buyerRemark: remark.trim() || undefined,
          }
        : {
            cartItemIds: request.cartItemIds,
            addressId: request.addressId,
            couponCode: request.couponCode,
            buyerRemark: remark.trim() || undefined,
          };
    let order: { orderNo: string };
    try {
      order = await api<{ orderNo: string }>("/orders", {
        method: "POST",
        json: payload,
      });
    } catch (error) {
      setSubmitError({ request, error });
      submitting.current = false;
      setPlacing(false);
      return;
    }
    if (request.kind === "cart") await refreshCart();
    if (active.current) navigate(`/orders/${order.orderNo}`, { replace: true });
  }

  if (!isDirect && (cart.loading || cart.error)) {
    return <ResourceState loading={cart.loading} error={cart.error} retry={cart.reload} />;
  }

  if (!isDirect && (!cartItemIds || !cartItemIds.length || cartItemIds.length > 100)) {
    let title = "没有待结算的商品";
    let hint = "请回到购物车，勾选要购买的可购商品。";
    if (cartItemIds === null) {
      title = "指定商品无法全部结算";
      hint = "结算链接中的商品可能已移除、取消勾选或库存不足，请回购物车重新确认。";
    } else if (cartItemIds && cartItemIds.length > 100) {
      title = "超出单笔订单商品条目限制";
      hint = "单笔订单最多选购 100 个商品条目，请回到购物车分开结算。";
    }
    return (
      <Empty title={title}>
        <p>{hint}</p>
        <Link className="lm-btn primary" to="/cart">
          返回购物车
        </Link>
      </Empty>
    );
  }

  const recoveryActions =
    addressError || issue !== undefined ? (
      <div className="lm-recovery-box">
        <Feedback error={addressError ? `收货地址刷新失败：${addressError}` : message(issue)} />
        <div className="lm-actions">
          {addressError && (
            <button className="lm-btn compact" type="button" onClick={addresses.reload}>
              重新获取地址
            </button>
          )}
          {Boolean(issue) && (
            <button className="lm-btn compact" type="button" onClick={retryQuote}>
              重新试算
            </button>
          )}
          {issueCode === "COUPON_UNAVAILABLE" && (
            <button className="lm-btn compact" type="button" onClick={() => applyCode("")}>
              不使用优惠券
            </button>
          )}
        </div>
      </div>
    ) : null;

  return (
    <div className="lm-commerce-grid">
      <div className="lm-checkout-main">
        <section className="lm-checkout-sec" aria-labelledby="checkout-address-heading">
          <header className="lm-checkout-sec-head">
            <h2 id="checkout-address-heading">收货地址</h2>
            <button
              className="lm-btn compact"
              type="button"
              disabled={placing || !addressList}
              onClick={() => setAddingAddress(true)}
            >
              <Plus size={15} aria-hidden="true" /> 新增收货地址
            </button>
          </header>

          <ResourceState
            loading={addresses.loading}
            error={addresses.error}
            retry={addresses.reload}
          />
          {addresses.refreshing && (
            <p className="lm-refresh-note" role="status">
              正在同步最新收货地址…
            </p>
          )}

          {addressList?.length ? (
            <fieldset
              className="lm-addr-grid"
              aria-labelledby="checkout-address-heading"
              disabled={placing}
            >
              {addressList.map((address) => (
                <label className="lm-addr-option" key={address.id}>
                  <input
                    type="radio"
                    name="checkout-address"
                    checked={addressId === address.id}
                    onChange={() => setAddressChoice(address.id)}
                  />
                  <span className="lm-addr-copy">
                    <span className="lm-addr-top">
                      <strong>{address.recipientName}</strong>
                      <span>{address.phone}</span>
                      {Boolean(address.isDefault) && <small className="lm-tag">默认地址</small>}
                    </span>
                    <span className="lm-addr-detail">
                      {address.province} {address.city} {address.district} {address.detail}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : (
            addressList && (
              <p className="lm-note-box">还没有收货地址，请先新增地址以完成费用试算。</p>
            )
          )}

          {addingAddress && (
            <AddressForm
              onClose={() => setAddingAddress(false)}
              onSave={(address) => {
                setPendingAddresses((currentPending) => [
                  ...currentPending
                    .filter((item) => item.id !== address.id)
                    .map((item) => (address.isDefault ? { ...item, isDefault: 0 } : item)),
                  address,
                ]);
                setAddressChoice(address.id);
                setAddingAddress(false);
                addresses.reload();
              }}
            />
          )}
        </section>

        <section className="lm-checkout-sec" aria-labelledby="checkout-offers-heading">
          <header className="lm-checkout-sec-head">
            <h2 id="checkout-offers-heading">优惠券与备注</h2>
          </header>

          {coupons.length > 0 && (
            <ul className="lm-checkout-coupons">
              {coupons.map((coupon) => {
                const applying = code.toLowerCase() === coupon.code.toLowerCase();
                const eligible = subtotal !== undefined && subtotal >= coupon.minOrderCents;
                const saving = subtotal !== undefined && eligible ? couponSavingCents(subtotal, coupon) : 0;
                return (
                  <li key={coupon.code}>
                    <button
                      className="lm-checkout-coupon"
                      type="button"
                      aria-pressed={applying}
                      disabled={placing || (!applying && !eligible)}
                      onClick={() => applyCode(applying ? "" : coupon.code)}
                    >
                      <strong>
                        {couponValue(coupon)}
                        {coupon.maxDiscountCents !== null && (
                          <small className="lm-coupon-cap">
                            {" "}
                            · 最高减 {money(coupon.maxDiscountCents)}
                          </small>
                        )}
                      </strong>
                      <span>{coupon.title}</span>
                      <small>
                        {coupon.minOrderCents ? `满 ${money(coupon.minOrderCents)} 可用` : "无金额门槛"} ·
                        有效至 {date(coupon.endsAt)}
                      </small>
                      <small className="lm-coupon-state">
                        {applying
                          ? `已选用 · 本单减 ${money(saving)} · 点击取消`
                          : eligible
                            ? `可用 · 本单减 ${money(saving)}`
                            : subtotal === undefined
                              ? "试算后核对门槛"
                              : `还差 ${money(coupon.minOrderCents - subtotal)}`}
                      </small>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <form
            className="lm-code-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!placing && unapplied && draft.trim()) applyCode(draft);
            }}
          >
            <label className="lm-field">
              优惠码
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={40}
                placeholder="输入优惠码，如 WELCOME20"
                disabled={placing}
              />
            </label>
            <button
              className="lm-btn"
              type="submit"
              disabled={placing || !unapplied || !draft.trim()}
            >
              使用
            </button>
            {(draft || code) && (
              <button
                className="lm-btn"
                type="button"
                disabled={placing}
                onClick={() => applyCode("")}
              >
                清除
              </button>
            )}
          </form>

          <details className="lm-remark-details">
            <summary>
              买家备注 <small className="lm-muted">选填{remark && ` · 已填写 ${number(remark.length)} 字`}</small>
            </summary>
            <label className="lm-field lm-remark-field">
              <span className="lm-sr-only">买家备注（选填，最多 500 字）</span>
              <textarea
                value={remark}
                onChange={(event) => setRemark(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="如有配送或商品说明，可在此填写"
                disabled={placing}
              />
              <small className="lm-char-count">{number(remark.length)} / 500 字</small>
            </label>
          </details>
        </section>

        <section
          className="lm-checkout-sec"
          aria-labelledby="checkout-products-heading"
          aria-busy={waiting || addressPending}
        >
          <header className="lm-checkout-sec-head">
            <h2 id="checkout-products-heading">
              {isDirect ? "立即购买商品" : "待购商品"}
            </h2>
          </header>

          {preview ? (
            <ul className="lm-checkout-items">
              {preview.items.map((item) => (
                <li key={item.cartItemId ?? item.skuId}>
                  <Link className="lm-line-prod" to={`/products/${item.productId}`}>
                    <span className="lm-thumb-box">
                      <ProductImage src={item.coverUrl} alt="" />
                    </span>
                    <span className="lm-line-prod-copy">
                      <strong>{item.title}</strong>
                      <small>{item.specSummary}</small>
                    </span>
                  </Link>
                  <span className="lm-muted">
                    {money(item.priceCents)} × {number(item.quantity)}
                  </span>
                  <strong>{money(item.subtotalCents)}</strong>
                </li>
              ))}
            </ul>
          ) : waiting ? (
            <ResourceState loading />
          ) : (
            <p className="lm-note-box">
              {issue ? "试算成功后将显示最新的商品明细。" : "选择收货地址后显示待购商品明细。"}
            </p>
          )}
        </section>
      </div>

      <aside
        className="lm-summary-card"
        aria-labelledby="checkout-summary-heading"
        aria-busy={waiting || addressPending || placing}
      >
        <h2 id="checkout-summary-heading">费用明细</h2>
        <dl className="lm-cost-list">
          <div>
            <dt>商品小计</dt>
            <dd>{displayQuote ? money(displayQuote.subtotalCents) : "—"}</dd>
          </div>
          <div>
            <dt>优惠券减免</dt>
            <dd>{displayQuote ? money(-displayQuote.couponDiscountCents || 0) : "—"}</dd>
          </div>
          <div>
            <dt>
              会员折扣{" "}
              {displayQuote && (
                <small>
                  {memberTier[displayQuote.memberTier]} · {memberDiscount[displayQuote.memberTier]}
                </small>
              )}
            </dt>
            <dd>{displayQuote ? money(-displayQuote.memberDiscountCents || 0) : "—"}</dd>
          </div>
          <div>
            <dt>
              运费 {displayQuote?.shippingFeeCents === 0 && <small>全场免运费</small>}
            </dt>
            <dd>{displayQuote ? money(displayQuote.shippingFeeCents) : "—"}</dd>
          </div>
          <div className="lm-cost-total">
            <dt>实付金额</dt>
            <dd className="lm-price" aria-live="polite" aria-atomic="true">
              {displayQuote ? (
                <>
                  <span className="lm-sr-only">实付金额 </span>
                  {money(displayQuote.payableAmountCents)}
                </>
              ) : waiting || addressPending ? (
                "试算中…"
              ) : (
                "—"
              )}
            </dd>
          </div>
        </dl>

        {recoveryActions}

        <button
          className="lm-btn primary lm-btn-full lm-summary-submit"
          type="button"
          disabled={!ready}
          onClick={() => void submit()}
        >
          {placing ? "正在提交…" : "提交订单"}
        </button>

        {!placing && !addressError && !issue && statusReason && (
          <p className="lm-summary-note" role="status">
            {statusReason}
          </p>
        )}
      </aside>

      <div className="lm-checkout-sticky" aria-label="结算金额与提交">
        <div className="lm-sticky-row">
          <button
            type="button"
            className="lm-sticky-amount"
            aria-expanded={showBreakdown}
            aria-controls="checkout-sticky-panel"
            aria-label={showBreakdown ? "收起费用明细" : "展开费用明细"}
            onClick={() => setShowBreakdown((open) => !open)}
          >
            <span>
              {addressError || issue
                ? "试算未完成"
                : addressPending || waiting
                  ? "试算中"
                  : !addressId
                    ? "缺收货地址"
                    : unapplied
                      ? "待确认优惠码"
                      : "实付金额"}
            </span>
            <strong className="lm-price" aria-live="polite" aria-atomic="true">
              {displayQuote ? (
                <>
                  <span className="lm-sr-only">实付金额 </span>
                  {money(displayQuote.payableAmountCents)}
                </>
              ) : addressPending || waiting ? (
                "重新试算中…"
              ) : (
                "—"
              )}
            </strong>
            <small>{showBreakdown ? "收起明细" : "费用明细"}</small>
          </button>
          <button
            className="lm-btn primary lm-sticky-submit"
            type="button"
            disabled={!ready}
            onClick={() => void submit()}
          >
            {placing ? "提交中…" : "提交订单"}
          </button>
        </div>

        {!showBreakdown && statusReason && (
          <div
            className={addressError || issue ? "lm-sticky-reason is-error" : "lm-sticky-reason"}
            role={addressError || issue ? "alert" : "status"}
          >
            {recoveryActions || <p className="lm-sticky-reason-text">{statusReason}</p>}
          </div>
        )}

        {showBreakdown && (
          <div id="checkout-sticky-panel" className="lm-sticky-panel">
            <dl className="lm-cost-list">
              <div>
                <dt>商品小计</dt>
                <dd>{displayQuote ? money(displayQuote.subtotalCents) : "—"}</dd>
              </div>
              <div>
                <dt>优惠券减免</dt>
                <dd>{displayQuote ? money(-displayQuote.couponDiscountCents || 0) : "—"}</dd>
              </div>
              <div>
                <dt>
                  会员折扣{" "}
                  {displayQuote && (
                    <small>
                      {memberTier[displayQuote.memberTier]} · {memberDiscount[displayQuote.memberTier]}
                    </small>
                  )}
                </dt>
                <dd>{displayQuote ? money(-displayQuote.memberDiscountCents || 0) : "—"}</dd>
              </div>
              <div>
                <dt>运费 {displayQuote?.shippingFeeCents === 0 && <small>全场免运费</small>}</dt>
                <dd>{displayQuote ? money(displayQuote.shippingFeeCents) : "—"}</dd>
              </div>
            </dl>
            {recoveryActions}
            {!addressError && !issue && statusReason && (
              <p className="lm-summary-note" role="status">
                {statusReason}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function CheckoutPage() {
  const [params] = useSearchParams();
  const { user } = useStore();
  const mode = useMemo<CheckoutMode | null>(() => {
    const hasItems = params.has("items");
    const hasSku = params.has("skuId") || params.has("quantity");
    if (hasItems && hasSku) return null;
    if (hasSku) {
      if (params.getAll("skuId").length !== 1 || params.getAll("quantity").length > 1) return null;
      const skuId = parsePositiveInt(params.get("skuId"));
      const rawQty = params.get("quantity");
      const quantity = rawQty === null ? 1 : parsePositiveInt(rawQty, 999);
      return skuId !== null && quantity !== null ? { kind: "direct", skuId, quantity } : null;
    }
    if (hasItems) {
      const values = params.getAll("items");
      if (values.length > 1) return null;
      const ids = parseItems(values[0]);
      return ids ? { kind: "cart", requested: ids } : null;
    }
    return { kind: "cart", requested: undefined };
  }, [params]);

  const modeKey =
    mode === null
      ? "invalid"
      : mode.kind === "direct"
        ? `direct:${mode.skuId}:${mode.quantity}`
        : `cart:${mode.requested?.join(",") ?? "all"}`;

  return (
    <div className="lm-container lm-page lm-commerce lm-checkout-page">
      <Link className="lm-back-link" to="/cart">
        <ArrowLeft size={15} aria-hidden="true" /> 返回购物车
      </Link>
      <header className="lm-page-head">
        <div>
          <h1>确认订单</h1>
        </div>
      </header>
      {mode === null ? (
        <Empty title="无法识别待结算商品">
          <p>结算链接无效，请回到购物车或商品详情重新选择商品。</p>
          <Link className="lm-btn primary" to="/cart">
            返回购物车
          </Link>
        </Empty>
      ) : (
        <CheckoutContents key={`${user?.id}:${modeKey}`} mode={mode} />
      )}
    </div>
  );
}
