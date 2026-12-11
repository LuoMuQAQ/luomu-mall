import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, message, newSubmissionKey, useResource } from "../../lib/api";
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

type OrderPayload =
  | {
      kind: "cart";
      cartItemIds: number[];
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
    }
  | {
      kind: "direct";
      skuId: number;
      quantity: number;
      addressId: number;
      couponCode?: string;
      buyerRemark?: string;
    };

interface PendingSubmission {
  key: string;
  userId: number;
  payload: OrderPayload;
  createdAt: string;
  lastError?: string;
}

interface Quote {
  subtotalCents: number;
  couponDiscountCents: number;
  memberDiscountCents: number;
  shippingFeeCents: number;
  payableAmountCents: number;
  memberTier: MemberTier;
  couponCode: string | null;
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

const SUBMISSION_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const SUBMISSION_PREFIX = "luomu.checkout.submission.";
const QUOTE_TIMEOUT_MS = 15_000;
const ORDER_TIMEOUT_MS = 20_000;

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

function storage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

function readPendingSubmission(key: string, userId: number): PendingSubmission | undefined {
  const box = storage();
  if (!box) return undefined;
  try {
    const raw = box.getItem(SUBMISSION_PREFIX + key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<PendingSubmission>;
    const payload = parsed.payload;
    const validPayload =
      payload &&
      typeof payload === "object" &&
      payload.kind === "cart"
        ? Array.isArray(payload.cartItemIds) && Number.isSafeInteger(payload.addressId)
        : payload &&
            typeof payload === "object" &&
            payload.kind === "direct" &&
            Number.isSafeInteger(payload.skuId) &&
            Number.isSafeInteger(payload.quantity) &&
            Number.isSafeInteger(payload.addressId);
    if (parsed.key !== key || parsed.userId !== userId || !validPayload) {
      box.removeItem(SUBMISSION_PREFIX + key);
      return undefined;
    }
    return parsed as PendingSubmission;
  } catch {
    return undefined;
  }
}

function writePendingSubmission(value: PendingSubmission) {
  try {
    storage()?.setItem(SUBMISSION_PREFIX + value.key, JSON.stringify(value));
  } catch {
    /* 浏览器禁用存储时，提交标识仍由 URL 保持；只是无法跨刷新恢复原参数。 */
  }
}

function clearPendingSubmission(key: string) {
  try {
    storage()?.removeItem(SUBMISSION_PREFIX + key);
  } catch {
    /* 忽略存储异常。 */
  }
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, text: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(text)), milliseconds);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        globalThis.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 无法确定服务端是否已提交的失败：网络中断、超时、5xx。明确的 4xx 业务错误不在此列。 */
function isAmbiguousFailure(error: unknown): boolean {
  if (error instanceof ApiError) return error.status >= 500 || error.status === 408 || error.status === 425;
  return true;
}

function ambiguousFailureMessage(error: unknown): string {
  if (error instanceof ApiError) return `${error.message} 未能确认订单是否已创建。`;
  if (error instanceof DOMException && error.name === "AbortError") {
    return "订单请求超时，未能确认订单是否已创建。";
  }
  return "网络连接中断，未能确认订单是否已创建。";
}

function orderBody(payload: OrderPayload, submissionKey: string) {
  const common = {
    addressId: payload.addressId,
    couponCode: payload.couponCode,
    buyerRemark: payload.buyerRemark,
    submissionKey,
  };
  return payload.kind === "cart"
    ? { ...common, cartItemIds: payload.cartItemIds }
    : { ...common, skuId: payload.skuId, quantity: payload.quantity };
}

function CheckoutContents({
  mode,
  submissionKey,
  onNewSubmission,
}: {
  mode: CheckoutMode;
  submissionKey: string;
  onNewSubmission: () => void;
}) {
  const { coupons, couponResource, refreshCart, user } = useStore();
  const navigate = useNavigate();
  const isDirect = mode.kind === "direct";
  const cart = useResource<{ items: CartItem[] }>(isDirect ? null : "/cart");
  const addresses = useResource<Address[]>("/addresses", { keepPreviousData: true });
  const [addressChoice, setAddressChoice] = useState<number | null | undefined>();
  const [pendingAddresses, setPendingAddresses] = useState<Address[]>([]);
  const [addingAddress, setAddingAddress] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [code, setCode] = useState("");
  const [draft, setDraft] = useState("");
  const [remark, setRemark] = useState("");
  const [quote, setQuote] = useState<QuoteState>();
  const [revision, revise] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [quoteRecovery, setQuoteRecovery] = useState(false);
  const [quoteRecoveryError, setQuoteRecoveryError] = useState("");
  const [recoveryNote, setRecoveryNote] = useState("");
  const [orderError, setOrderError] = useState<{ message: string; code?: string }>();
  const [needsNewSubmission, setNeedsNewSubmission] = useState(false);
  const [unavailableCoupons, setUnavailableCoupons] = useState<ReadonlySet<string>>(() => new Set());
  const [pending, setPending] = useState<PendingSubmission | undefined>(() =>
    user ? readPendingSubmission(submissionKey, user.id) : undefined,
  );
  const [pendingError, setPendingError] = useState(() => pending?.lastError ?? "");
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  const recovering = useRef(false);
  const confirmingSubmission = useRef(false);
  const active = useRef(false);
  const quoteSeq = useRef(0);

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

  // addressChoice === null 表示恢复后发现原地址已不可用，必须由用户重新选择，不能静默回退到其他地址。
  const selectedAddress =
    addressChoice === null
      ? undefined
      : addressChoice !== undefined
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
  // revision 与业务字段分开：即使地址、SKU、件数或 items 完全没变，也能强制发出新试算。
  }, [addressId, cartItemIds, code, itemsKey, mode, revision]);

  useEffect(() => {
    const seq = ++quoteSeq.current;
    if (!request) return;
    const controller = new AbortController();
    let timedOut = false;
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, QUOTE_TIMEOUT_MS);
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
        globalThis.clearTimeout(timer);
        if (controller.signal.aborted && !timedOut) return;
        if (quoteSeq.current !== seq) return;
        setQuoteRecoveryError("");
        setRecoveryNote("");
        if (data.couponCode) {
          setUnavailableCoupons((current) => {
            const key = data.couponCode!.toUpperCase();
            if (!current.has(key)) return current;
            const next = new Set(current);
            next.delete(key);
            return next;
          });
        }
        setQuote({
          request,
          result: { data },
          lastSubtotal: { itemsKey: itemsKey!, cents: data.subtotalCents },
        });
      },
      (error: unknown) => {
        globalThis.clearTimeout(timer);
        if (controller.signal.aborted && !timedOut) return;
        if (quoteSeq.current !== seq) return;
        if (
          !timedOut &&
          error instanceof ApiError &&
          error.code === "COUPON_UNAVAILABLE" &&
          request.couponCode
        ) {
          setUnavailableCoupons((current) => {
            const currentKey = request.couponCode!.toUpperCase();
            if (current.has(currentKey)) return current;
            const next = new Set(current);
            next.add(currentKey);
            return next;
          });
        }
        setQuote((previous) => ({
          request,
          result: { error: timedOut ? new Error("试算请求超时，请重新试算。") : error },
          lastSubtotal: previous?.lastSubtotal,
        }));
      },
    );
    return () => {
      globalThis.clearTimeout(timer);
      controller.abort();
    };
  }, [itemsKey, request]);

  const current = quote?.request === request ? quote.result : undefined;
  const issue = current?.error;
  const preview = issue ? undefined : current?.data;
  const addressPending = addresses.loading || addresses.refreshing;
  const addressError = addresses.error;
  // 旧报价已被恢复流程主动失效时，不能因为 request 仍在就永远显示「正在试算」；
  // 刷新失败后应立刻回到可解释的失败状态。
  const waiting = Boolean(request && !current && !quoteRecoveryError && !addressError);
  const unapplied = draft.trim() !== code;
  const displayQuote =
    !pending && !addressPending && !addressError && !unapplied && !quoteRecovery
      ? preview
      : undefined;
  const subtotal =
    quote?.lastSubtotal && quote.lastSubtotal.itemsKey === itemsKey
      ? quote.lastSubtotal.cents
      : undefined;
  const issueCode = issue instanceof ApiError ? issue.code : undefined;
  const selectedCoupon = coupons.find(
    (coupon) => coupon.code.toLowerCase() === code.toLowerCase(),
  );
  const quoteBusy = Boolean((request && waiting) || addressPending || quoteRecovery);
  const locked =
    placing || confirming || quoteRecovery || Boolean(pending) || needsNewSubmission;
  const ready = Boolean(
    displayQuote &&
      !locked &&
      !addingAddress &&
      !unapplied &&
      !addressPending &&
      !addressError,
  );

  const errorText = addressError
    ? `收货地址刷新失败：${addressError}`
    : quoteRecoveryError || (issue ? message(issue) : orderError?.message ?? "");

  const statusReason = pending
    ? undefined
    : quoteRecovery
    ? "正在重新核对地址、购物袋并试算…"
    : addressPending && waiting
      ? "正在同步收货地址并试算…"
      : addressPending
        ? "正在同步收货地址…"
        : waiting
          ? "正在重新试算订单金额…"
          : !addressId
            ? recoveryNote || "请先选择或新增收货地址。"
            : unapplied
              ? "请先点击「使用」或「清除」输入的优惠码。"
              : undefined;

  function applyCode(value: string) {
    const previous = code.toUpperCase();
    const next = value.trim();
    setDraft(next);
    setCode(next);
    setOrderError(undefined);
    setQuoteRecoveryError("");
    setRecoveryNote("");
    // 取消一张已被服务端拒绝的券后刷新可用券列表，避免已经耗尽/过期的券继续显示为「可用」。
    if (!next && unavailableCoupons.has(previous)) couponResource.reload();
  }

  function chooseAddress(id: number) {
    setAddressChoice(id);
    setOrderError(undefined);
    setQuoteRecoveryError("");
    setRecoveryNote("");
  }

  async function retryQuote() {
    if (recovering.current || placing || confirming || quoteRecovery || pending || needsNewSubmission) return;
    recovering.current = true;
    const plan =
      addressError ||
      issueCode === "ADDRESS_NOT_FOUND" ||
      orderError?.code === "ADDRESS_NOT_FOUND"
        ? "address"
        : !isDirect &&
            (issueCode === "CART_CHANGED" ||
              issueCode === "STOCK_INSUFFICIENT" ||
              orderError?.code === "CART_CHANGED" ||
              orderError?.code === "STOCK_INSUFFICIENT")
          ? "cart"
          : "quote";
    const quotedAddressId = request?.addressId ?? addressId;
    setQuoteRecovery(true);
    setQuoteRecoveryError("");
    setRecoveryNote("");
    setOrderError(undefined);
    // 立即失效旧报价，避免旧错误、旧价格在恢复期间继续显示或开放提交。
    setQuote(undefined);
    quoteSeq.current++;
    try {
      if (plan === "address") {
        const next = await withTimeout(
          addresses.reload(),
          QUOTE_TIMEOUT_MS,
          "收货地址刷新超时，请重试。",
        );
        if (!next) throw new Error("收货地址刷新失败，请重试。");
        if (quotedAddressId !== undefined && !next.some((item) => item.id === quotedAddressId)) {
          setAddressChoice(null);
          setRecoveryNote("原收货地址已不可用，请重新选择收货地址后再试算。");
          return;
        }
      } else if (plan === "cart") {
        const next = await withTimeout(
          cart.reload(),
          QUOTE_TIMEOUT_MS,
          "购物袋刷新超时，请重试。",
        );
        if (!next) throw new Error("购物袋刷新失败，请重试。");
      }
      // 无论刷新结果是否与旧请求完全相同，都主动发起新的试算。
      revise((value) => value + 1);
    } catch (error) {
      setQuoteRecoveryError(message(error));
    } finally {
      recovering.current = false;
      setQuoteRecovery(false);
    }
  }

  async function postOrder(payload: OrderPayload, key: string) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), ORDER_TIMEOUT_MS);
    try {
      return await api<{ orderNo: string; status: string }>("/orders", {
        method: "POST",
        json: orderBody(payload, key),
        signal: controller.signal,
      });
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  async function submit() {
    if (!request || !ready || submitting.current || pending) return;
    submitting.current = true;
    setPlacing(true);
    setOrderError(undefined);
    setQuoteRecoveryError("");
    const payload: OrderPayload =
      request.kind === "direct"
        ? {
            kind: "direct",
            skuId: request.skuId,
            quantity: request.quantity,
            addressId: request.addressId,
            couponCode: request.couponCode,
            buyerRemark: remark.trim() || undefined,
          }
        : {
            kind: "cart",
            cartItemIds: request.cartItemIds,
            addressId: request.addressId,
            couponCode: request.couponCode,
            buyerRemark: remark.trim() || undefined,
          };
    const attempt: PendingSubmission = {
      key: submissionKey,
      userId: user?.id ?? 0,
      payload,
      createdAt: new Date().toISOString(),
    };
    // 在请求发出前持久化，页面刷新或浏览器崩溃后仍能找回同一标识与原提交参数。
    writePendingSubmission(attempt);
    try {
      const order = await postOrder(payload, submissionKey);
      if (active.current) {
        clearPendingSubmission(submissionKey);
        setPending(undefined);
        setPendingError("");
        if (payload.kind === "cart") await refreshCart();
        navigate(`/orders/${order.orderNo}`, { replace: true });
      }
    } catch (error) {
      if (isAmbiguousFailure(error)) {
        const text = ambiguousFailureMessage(error);
        const saved = { ...attempt, lastError: text };
        writePendingSubmission(saved);
        setPending(saved);
        setPendingError(text);
      } else {
        clearPendingSubmission(submissionKey);
        const code = error instanceof ApiError ? error.code : undefined;
        setOrderError({ message: message(error), code });
        if (code === "SUBMISSION_CONFLICT") {
          setNeedsNewSubmission(true);
        } else {
          // 明确失败时服务端事务已经回滚；立即重新试算，让价格、优惠券与本单真实状态一致。
          setQuote(undefined);
          quoteSeq.current++;
          revise((value) => value + 1);
        }
      }
    } finally {
      submitting.current = false;
      setPlacing(false);
    }
  }

  async function recoverSubmission() {
    if (!pending || confirmingSubmission.current) return;
    confirmingSubmission.current = true;
    setConfirming(true);
    setPendingError("");
    try {
      // 使用原标识与原参数重发：服务端先查找已完成的原请求，找不到才会真正创建。
      const order = await postOrder(pending.payload, pending.key);
      if (active.current) {
        clearPendingSubmission(pending.key);
        setPending(undefined);
        setPendingError("");
        if (pending.payload.kind === "cart") await refreshCart();
        navigate(`/orders/${order.orderNo}`, { replace: true });
      }
    } catch (error) {
      if (isAmbiguousFailure(error)) {
        const text = ambiguousFailureMessage(error);
        const saved = { ...pending, lastError: text };
        writePendingSubmission(saved);
        setPending(saved);
        setPendingError(text);
      } else {
        clearPendingSubmission(pending.key);
        setPending(undefined);
        const code = error instanceof ApiError ? error.code : undefined;
        setOrderError({ message: message(error), code });
        if (code === "SUBMISSION_CONFLICT") {
          setNeedsNewSubmission(true);
        } else {
          setQuote(undefined);
          quoteSeq.current++;
          revise((value) => value + 1);
        }
      }
    } finally {
      confirmingSubmission.current = false;
      setConfirming(false);
    }
  }

  function beginNewSubmission() {
    if (pending) clearPendingSubmission(pending.key);
    clearPendingSubmission(submissionKey);
    setPending(undefined);
    setPendingError("");
    setOrderError(undefined);
    setQuoteRecoveryError("");
    setRecoveryNote("");
    setNeedsNewSubmission(false);
    setQuote(undefined);
    quoteSeq.current++;
    onNewSubmission();
  }

  const primaryAction = pending
    ? () => void recoverSubmission()
    : needsNewSubmission
      ? beginNewSubmission
      : () => void submit();
  const primaryLabel = pending
    ? confirming
      ? "正在确认…"
      : "确认提交结果"
    : needsNewSubmission
      ? "开始新的购买"
      : placing
        ? "正在提交…"
        : quoteRecovery || waiting || addressPending
          ? "正在试算…"
          : "提交订单";
  const primaryDisabled = pending ? confirming : needsNewSubmission ? false : !ready;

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

  const pendingBox = pending ? (
    <div className="lm-pending-box" role="group" aria-label="订单提交结果待确认">
      <strong>订单提交结果待确认</strong>
      <p role="status" aria-live="polite">
        {pendingError || "上次提交没有收到可确认的响应，请先确认这次提交是否已生成订单。"}
      </p>
      <p className="lm-muted">
        确认时会沿用同一提交标识与原提交参数查找原订单；若原请求未到达服务端，则按原参数重新提交一次。
      </p>
      <div className="lm-actions">
        <button
          className="lm-btn primary compact"
          type="button"
          disabled={confirming}
          onClick={() => void recoverSubmission()}
        >
          {confirming ? "正在确认…" : "确认提交结果"}
        </button>
      </div>
    </div>
  ) : null;

  const recoveryActions = pending ? (
    pendingBox
  ) : errorText || recoveryNote ? (
    <div className="lm-recovery-box">
      {errorText && <Feedback error={errorText} />}
      {recoveryNote && (
        <p className="lm-summary-note" role="status">
          {recoveryNote}
        </p>
      )}
      <div className="lm-actions">
        {(addressError || issue || quoteRecoveryError || orderError) && !needsNewSubmission && (
          <button
            className="lm-btn compact"
            type="button"
            disabled={quoteRecovery || placing || confirming}
            onClick={() => void retryQuote()}
          >
            {addressError ? "重新获取地址并试算" : "重新试算"}
          </button>
        )}
        {needsNewSubmission && (
          <button className="lm-btn primary compact" type="button" onClick={beginNewSubmission}>
            开始新的购买
          </button>
        )}
        {selectedCoupon && !needsNewSubmission && (
          <button
            className="lm-btn compact"
            type="button"
            disabled={locked}
            onClick={() => applyCode("")}
          >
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
              disabled={locked || !addressList}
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
              disabled={locked}
            >
              {addressList.map((address) => (
                <label className="lm-addr-option" key={address.id}>
                  <input
                    type="radio"
                    name="checkout-address"
                    checked={addressId === address.id}
                    onChange={() => chooseAddress(address.id)}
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
                setOrderError(undefined);
                setQuoteRecoveryError("");
                setRecoveryNote("");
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
                const saving =
                  subtotal !== undefined && eligible ? couponSavingCents(subtotal, coupon) : 0;
                              const applied = Boolean(
                  applying &&
                    displayQuote &&
                    displayQuote.couponCode?.toUpperCase() === coupon.code.toUpperCase(),
                );
                const unavailable = unavailableCoupons.has(coupon.code.toUpperCase());
                const stateText = applying
                  ? pending
                    ? "待确认 · 请先确认这次提交"
                    : quoteBusy
                      ? "正在核算本单减免…"
                      : applied && displayQuote
                        ? `已使用 · 本单实减 ${money(displayQuote.couponDiscountCents)}`
                        : issueCode === "COUPON_MIN_ORDER"
                        ? "未抵扣 · 还未达到使用门槛"
                        : errorText
                          ? "未抵扣 · 本单试算未完成"
                          : displayQuote
                            ? "未抵扣 · 本单未使用该券"
                            : "未抵扣 · 请先补全收货地址"
                  : unavailable
                    ? "当前不可用 · 额度或有效期已变化"
                    : eligible && subtotal !== undefined
                      ? `可用 · 预计减 ${money(saving)}`
                      : subtotal === undefined
                        ? "试算后核对门槛"
                        : `还差 ${money(coupon.minOrderCents - subtotal)}`;
                return (
                  <li key={coupon.code}>
                    <button
                      className="lm-checkout-coupon"
                      type="button"
                      aria-pressed={applying}
                      disabled={locked || (!applying && (!eligible || unavailable))}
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
                      <small className="lm-coupon-state">{stateText}</small>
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
              if (!locked && unapplied && draft.trim()) applyCode(draft);
            }}
          >
            <label className="lm-field">
              优惠码
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={40}
                placeholder="输入优惠码，如 WELCOME20"
                disabled={locked}
              />
            </label>
            <button
              className="lm-btn"
              type="submit"
              disabled={locked || !unapplied || !draft.trim()}
            >
              使用
            </button>
            {(draft || code) && (
              <button
                className="lm-btn"
                type="button"
                disabled={locked}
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
                disabled={locked}
              />
              <small className="lm-char-count">{number(remark.length)} / 500 字</small>
            </label>
          </details>
        </section>

        <section
          className="lm-checkout-sec"
          aria-labelledby="checkout-products-heading"
          aria-busy={waiting || addressPending || quoteRecovery}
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
        aria-busy={waiting || addressPending || quoteRecovery || placing || confirming}
      >
        <h2 id="checkout-summary-heading">费用明细</h2>
        <dl className="lm-cost-list">
          <div>
            <dt>商品小计</dt>
            <dd>{displayQuote ? money(displayQuote.subtotalCents) : "—"}</dd>
          </div>
          <div>
            <dt>优惠券减免</dt>
            <dd>
              {displayQuote
                ? money(-displayQuote.couponDiscountCents || 0)
                : pending && selectedCoupon
                  ? "待确认"
                  : selectedCoupon && quoteBusy
                    ? "核算中…"
                    : selectedCoupon && errorText
                      ? "未抵扣"
                      : "—"}
            </dd>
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
              {pending ? (
                "待确认"
              ) : displayQuote ? (
                <>
                  <span className="lm-sr-only">实付金额 </span>
                  {money(displayQuote.payableAmountCents)}
                </>
              ) : waiting || addressPending || quoteRecovery ? (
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
          disabled={primaryDisabled}
          onClick={primaryAction}
        >
          {primaryLabel}
        </button>

        {!placing && !errorText && statusReason && (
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
              {pending
                ? "订单待确认"
                : needsNewSubmission
                  ? "需重新提交"
                  : errorText
                    ? "试算未完成"
                    : quoteRecovery || addressPending || waiting
                      ? "试算中"
                      : !addressId
                        ? "缺收货地址"
                        : unapplied
                          ? "待确认优惠码"
                          : "实付金额"}
            </span>
            <strong className="lm-price" aria-live="polite" aria-atomic="true">
              {pending ? (
                "待确认"
              ) : displayQuote ? (
                <>
                  <span className="lm-sr-only">实付金额 </span>
                  {money(displayQuote.payableAmountCents)}
                </>
              ) : quoteRecovery || addressPending || waiting ? (
                "重新试算中…"
              ) : (
                "—"
              )}
            </strong>
            <small>
              {displayQuote && displayQuote.couponDiscountCents > 0
                ? `已减 ${money(displayQuote.couponDiscountCents)} · ${showBreakdown ? "收起明细" : "费用明细"}`
                : showBreakdown
                  ? "收起明细"
                  : "费用明细"}
            </small>
          </button>
          <button
            className="lm-btn primary lm-sticky-submit"
            type="button"
            disabled={primaryDisabled}
            onClick={primaryAction}
          >
            {primaryLabel}
          </button>
        </div>

        {!showBreakdown && (statusReason || recoveryActions) && (
          <div
            className={errorText || recoveryNote ? "lm-sticky-reason is-error" : "lm-sticky-reason"}
            role={errorText || recoveryNote ? "alert" : "status"}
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
                <dd>
                  {displayQuote
                    ? money(-displayQuote.couponDiscountCents || 0)
                    : pending && selectedCoupon
                      ? "待确认"
                      : selectedCoupon && quoteBusy
                        ? "核算中…"
                        : selectedCoupon && errorText
                          ? "未抵扣"
                          : "—"}
                </dd>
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
            {!errorText && statusReason && (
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
  const [params, setParams] = useSearchParams();
  const { user } = useStore();
  const rawSubmission = params.get("submission");
  const validSubmission =
    rawSubmission && SUBMISSION_PATTERN.test(rawSubmission) ? rawSubmission : undefined;
  const [fallbackSubmission] = useState(() => newSubmissionKey());
  const submissionKey = validSubmission ?? fallbackSubmission;

  // 直接打开 /checkout 时补一个稳定标识；刷新页面会复用 URL 中的同一个值。
  useEffect(() => {
    if (validSubmission === submissionKey) return;
    setParams(
      (existing) => {
        const next = new URLSearchParams(existing);
        next.set("submission", submissionKey);
        return next;
      },
      { replace: true },
    );
  }, [submissionKey, setParams, validSubmission]);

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

  function beginNewSubmission() {
    if (validSubmission) clearPendingSubmission(validSubmission);
    const next = newSubmissionKey();
    setParams(
      (existing) => {
        const params = new URLSearchParams(existing);
        params.set("submission", next);
        return params;
      },
      { replace: true },
    );
  }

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
        <CheckoutContents
          key={`${user?.id}:${modeKey}:${submissionKey}`}
          mode={mode}
          submissionKey={submissionKey}
          onNewSubmission={beginNewSubmission}
        />
      )}
    </div>
  );
}
