import { ArrowLeft, ChevronDown, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, message, newAttemptId, newSubmissionKey, useResource } from "../../lib/api";
import { date, memberDiscount, memberTier, money, number } from "../../lib/format";
import { ProductPhoto } from "../../components/ProductPhoto";
import { AddressForm } from "./AddressForm";
import {
  claimCheckoutBegin,
  clearCheckoutBegin,
  clearCheckoutResume,
  clearPendingSubmission,
  isCheckoutBegin,
  markCheckoutBegin,
  markCheckoutResume,
  pendingOwners,
  pendingSubmissionBelongsTo,
  readPendingSubmission,
  shouldResumeCheckout,
  writePendingSubmission,
} from "./checkoutStorage";
import type { OrderPayload, PendingSubmission, SubmissionSnapshot } from "./checkoutStorage";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, ResourceState } from "./StoreUI";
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
  couponCode: string | null;
  quoteToken?: string;
  quoteExpiresAt?: string;
  address: SubmissionSnapshot["address"];
  items: (Pick<CartItem, "productId" | "title" | "coverUrl" | "specSummary" | "priceCents" | "quantity"> & {
    cartItemId: number | null;
    skuId: number;
    subtotalCents: number;
  })[];
}

interface SubmissionLookup {
  found: boolean;
  orderNo?: string;
  status?: string;
  createdAt?: string;
  expiresAt?: string;
}

type QuoteResult = { data: Quote; error?: never } | { data?: never; error: unknown };
interface QuoteState {
  request: QuoteRequest;
  result: QuoteResult;
  lastSubtotal?: { itemsKey: string; cents: number };
}

type LookupState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "missing"; checkedAt: string }
  | { status: "error"; text: string; auth: boolean };

const SUBMISSION_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const QUOTE_TIMEOUT_MS = 15_000;
const ORDER_TIMEOUT_MS = 20_000;
const LOOKUP_TIMEOUT_MS = 15_000;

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

/** 无法确定服务端是否已提交的失败：网络中断、超时、5xx 与登录失效。明确的 4xx 业务错误不在此列。 */
function isAmbiguousFailure(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status >= 500 || error.status === 401 || error.status === 408 || error.status === 425;
  }
  return true;
}

// 顾客能直接看懂的收尾句：先说清楚「不确定有没有提交成功」，再给出只读查单这条唯一安全路径。
const UNCONFIRMED_ORDER = "暂时无法确认订单是否提交成功。请先查询原订单，避免重复下单。";
const UNCONFIRMED_ORDER_AUTH =
  "暂时无法确认订单是否提交成功。请重新登录后先查询原订单，避免重复下单。";

function ambiguousFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.status === 401 ? `登录状态已失效，${UNCONFIRMED_ORDER_AUTH}` : UNCONFIRMED_ORDER;
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return `提交等待超时，${UNCONFIRMED_ORDER}`;
  }
  return `网络连接中断，${UNCONFIRMED_ORDER}`;
}

function orderBody(payload: OrderPayload, submissionKey: string, quoteToken?: string) {
  const common = {
    addressId: payload.addressId,
    couponCode: payload.couponCode,
    buyerRemark: payload.buyerRemark,
    submissionKey,
    ...(quoteToken ? { quoteToken } : {}),
  };
  return payload.kind === "cart"
    ? { ...common, cartItemIds: payload.cartItemIds }
    : { ...common, skuId: payload.skuId, quantity: payload.quantity };
}

/** 比较地址正文时只取用户可见的六个字段，不用地址 ID 代替正文一致。 */
function addressBody(address: SubmissionSnapshot["address"]): string {
  return [
    address.recipientName,
    address.phone,
    address.province,
    address.city,
    address.district,
    address.detail,
  ].map((value) => value.trim()).join("\u0000");
}

/** 地址发生变化时按字段给出中文名，顾客不用逐字比对两段地址就知道变了哪几项。 */
const ADDRESS_FIELDS: { key: keyof SubmissionSnapshot["address"]; label: string }[] = [
  { key: "recipientName", label: "收货人" },
  { key: "phone", label: "电话" },
  { key: "province", label: "省份" },
  { key: "city", label: "城市" },
  { key: "district", label: "区县" },
  { key: "detail", label: "详细地址" },
];

function AddressConfirmation({ address }: { address?: SubmissionSnapshot["address"] }) {
  if (!address) {
    return <p className="lm-muted">金额核算完成后，这里显示实际收货人、电话与完整地址。</p>;
  }
  return (
    <div className="lm-confirm-address lm-confirm-box" aria-live="polite">
      <p className="lm-confirm-person">
        <strong>{address.recipientName}</strong>
        <span>{address.phone}</span>
      </p>
      <p className="lm-confirm-lines">
        {address.province} {address.city} {address.district}
        <br />
        {address.detail}
      </p>
    </div>
  );
}

function SubmissionQueryPanel({
  submissionKey,
  lookup,
  onQuery,
  loginHref,
}: {
  submissionKey: string;
  lookup: LookupState;
  onQuery: () => void;
  loginHref: string;
}) {
  const checking = lookup.status === "checking";
  return (
    <section className="chk-query lm-original-query" aria-label="查询原提交">
      <div>
        <strong>查询原提交</strong>
        <p className="chk-note">
          本次提交编号 <code>{submissionKey}</code>。这里只查询已经生成的订单，
          不会再提交一次，也不会改动购物袋、库存或优惠券。
        </p>
        {checking && (
          <p className="chk-note" role="status" aria-live="polite">
            正在查询这次提交是否已生成订单…
          </p>
        )}
        {lookup.status === "missing" && (
          <p className="chk-note-box" role="status">
            还没查到订单。如果原提交仍在处理中，可以稍后再查；订单一经生成，查询会直接打开它。
          </p>
        )}
        {lookup.status === "error" && <Feedback error={lookup.text} />}
      </div>
      <div className="lm-actions">
        <button className="lm-btn compact" type="button" disabled={checking} onClick={onQuery}>
          {checking ? "正在查询…" : lookup.status === "missing" ? "再次查询原提交" : "查询原提交"}
        </button>
        {lookup.status === "error" && lookup.auth && (
          <Link className="lm-btn compact" to={loginHref}>
            重新登录并继续查询
          </Link>
        )}
      </div>
    </section>
  );
}

function snapshotFromQuote(quote: Quote): SubmissionSnapshot {
  return {
    items: quote.items.map((item) => ({
      title: item.title,
      specSummary: item.specSummary,
      quantity: item.quantity,
      priceCents: item.priceCents,
      subtotalCents: item.subtotalCents,
    })),
    address: quote.address,
    couponCode: quote.couponCode,
    subtotalCents: quote.subtotalCents,
    couponDiscountCents: quote.couponDiscountCents,
    memberDiscountCents: quote.memberDiscountCents,
    shippingFeeCents: quote.shippingFeeCents,
    payableAmountCents: quote.payableAmountCents,
    createdAt: new Date().toISOString(),
  };
}

function SubmissionSummary({ pending }: { pending: PendingSubmission }) {
  const snapshot = pending.snapshot;
  if (!snapshot) {
    return (
      <div className="lm-recovery-summary">
        <p className="lm-muted">
          这次提交没有留下商品、地址或金额记录，只能显示当时的提交编号。
          为避免把现在的购物袋或默认地址当成原购买内容，这里不读取当前页面数据。
        </p>
        <dl>
          <div>
            <dt>购买方式</dt>
            <dd>
              {pending.payload.kind === "direct"
                ? `立即购买 ${number(pending.payload.quantity)} 件（商品编号 ${pending.payload.skuId}）`
                : `购物袋条目 ${pending.payload.cartItemIds.join("、")}`}
            </dd>
          </div>
          <div>
            <dt>原收货地址编号</dt>
            <dd>{pending.payload.addressId}</dd>
          </div>
          <div>
            <dt>原优惠码</dt>
            <dd>{pending.payload.couponCode || "未使用"}</dd>
          </div>
          {pending.payload.buyerRemark && (
            <div>
              <dt>买家备注</dt>
              <dd>{pending.payload.buyerRemark}</dd>
            </div>
          )}
        </dl>
      </div>
    );
  }
  return (
    <div className="lm-recovery-summary">
      <ul className="lm-recovery-items">
        {snapshot.items.map((item, index) => (
          <li key={`${item.title}-${index}`}>
            <span>
              <strong>{item.title}</strong>
              <small>
                {item.specSummary} · {money(item.priceCents)} × {number(item.quantity)}
              </small>
            </span>
            <strong>{money(item.subtotalCents)}</strong>
          </li>
        ))}
      </ul>
      <dl>
        <div>
          <dt>收货地址</dt>
          <dd>
            {snapshot.address.recipientName} · {snapshot.address.phone}
            <br />
            {snapshot.address.province} {snapshot.address.city} {snapshot.address.district}{" "}
            {snapshot.address.detail}
          </dd>
        </div>
        <div>
          <dt>优惠</dt>
          <dd>
            {snapshot.couponCode ? `优惠码 ${snapshot.couponCode}` : "未使用优惠码"}
            {snapshot.couponDiscountCents > 0
              ? ` · 券减 ${money(snapshot.couponDiscountCents)}`
              : ""}
            {snapshot.memberDiscountCents > 0
              ? ` · 会员减 ${money(snapshot.memberDiscountCents)}`
              : ""}
          </dd>
        </div>
        <div>
          <dt>原提交金额</dt>
          <dd>
            商品小计 {money(snapshot.subtotalCents)} · 应付金额 {money(snapshot.payableAmountCents)}
          </dd>
        </div>
        {pending.payload.buyerRemark && (
          <div>
            <dt>买家备注</dt>
            <dd>{pending.payload.buyerRemark}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function CheckoutContents({
  mode,
  submissionKey,
  resume,
  lookup,
  onQuerySubmission,
  loginHref,
  onAmbiguous,
  onConflict,
  onConfirmed,
}: {
  mode: CheckoutMode;
  submissionKey: string;
  resume?: PendingSubmission;
  lookup: LookupState;
  onQuerySubmission: () => void;
  loginHref: string;
  onAmbiguous: (attempt: PendingSubmission, reason: "ambiguous" | "auth") => void;
  onConflict: (attempt: PendingSubmission) => void;
  onConfirmed: (orderNo: string) => void;
}) {
  const {
    coupons,
    couponResource,
    refreshCart,
    user,
    sessionGeneration,
    isSessionCurrent,
  } = useStore();
  const userId = user!.id;
  const isDirect = mode.kind === "direct";
  const cart = useResource<{ items: CartItem[] }>(isDirect ? null : "/cart");
  const addresses = useResource<Address[]>("/addresses", { keepPreviousData: true });
  const resumePayload = resume?.payload;
  const [addressChoice, setAddressChoice] = useState<number | null | undefined>(
    resumePayload?.addressId,
  );
  const [pendingAddresses, setPendingAddresses] = useState<Address[]>([]);
  const [addingAddress, setAddingAddress] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [code, setCode] = useState(resumePayload?.couponCode ?? "");
  const [draft, setDraft] = useState(resumePayload?.couponCode ?? "");
  const [remark, setRemark] = useState(resumePayload?.buyerRemark ?? "");
  const [quote, setQuote] = useState<QuoteState>();
  const [revision, revise] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [quoteRecovery, setQuoteRecovery] = useState(false);
  const [quoteRecoveryError, setQuoteRecoveryError] = useState("");
  const [recoveryNote, setRecoveryNote] = useState("");
  const [orderError, setOrderError] = useState<{ message: string; code?: string }>();
  const [unavailableCoupons, setUnavailableCoupons] = useState<ReadonlySet<string>>(() => new Set());
  const [addressAcknowledged, setAddressAcknowledged] = useState<string>();
  const [clock, setClock] = useState(() => Date.now());
  const submitting = useRef(false);
  const recovering = useRef(false);
  const active = useRef(false);
  const quoteSeq = useRef(0);
  const checkedResumeAddress = useRef(false);
  // 上一次真正展示过的有效报价金额。旧报价被服务端拒绝（购物袋/库存/优惠变化）或
  // 过期重新试算后，用它把「从哪里变到哪里」摊开给顾客核对，避免新金额悄悄替换旧金额。
  const quotedAmounts = useRef<
    | {
        itemsKey: string;
        subtotalCents: number;
        payableAmountCents: number;
      }
    | undefined
  >(undefined);
  const reviewPending = useRef(false);
  const [amountReview, setAmountReview] = useState<{
    from: { subtotalCents: number; payableAmountCents: number };
    to: { subtotalCents: number; payableAmountCents: number };
  }>();
  const [amountReviewed, setAmountReviewed] = useState(false);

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

  // 继续一次未确认提交时，必须尝试使用原地址；原地址被删除时明确要求重选，
  // 不能静默回退到当前默认地址。
  useEffect(() => {
    if (
      checkedResumeAddress.current ||
      !resumePayload ||
      addresses.loading ||
      addresses.refreshing ||
      addresses.error ||
      !addressList
    ) {
      return;
    }
    checkedResumeAddress.current = true;
    if (!addressList.some((address) => address.id === resumePayload.addressId)) {
      setAddressChoice(null);
      setRecoveryNote("原收货地址已不可用，请重新选择收货地址后再核对金额。");
    }
  }, [addressList, addresses.error, addresses.loading, addresses.refreshing, resumePayload]);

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
        setOrderError(undefined);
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
        // 旧报价被拒绝或过期后重新试算成功时，若金额与上一次不同，必须让顾客核对差异。
        const previous = quotedAmounts.current;
        if (reviewPending.current && previous && previous.itemsKey === itemsKey) {
          reviewPending.current = false;
          if (
            previous.subtotalCents !== data.subtotalCents ||
            previous.payableAmountCents !== data.payableAmountCents
          ) {
            setAmountReview({
              from: {
                subtotalCents: previous.subtotalCents,
                payableAmountCents: previous.payableAmountCents,
              },
              to: {
                subtotalCents: data.subtotalCents,
                payableAmountCents: data.payableAmountCents,
              },
            });
            setAmountReviewed(false);
          }
        }
        quotedAmounts.current = {
          itemsKey: itemsKey!,
          subtotalCents: data.subtotalCents,
          payableAmountCents: data.payableAmountCents,
        };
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
          // 浏览器网络层的英文报错（如 Failed to fetch）不能直接给顾客看。
          result: {
            error: timedOut
              ? new Error("金额核算超时，请重新核算。")
              : error instanceof ApiError
                ? error
                : new Error("暂时无法获取订单金额，请检查网络后重新核算。"),
          },
          lastSubtotal: previous?.lastSubtotal,
        }));
        // 试算失败后原报价已经作废，下一次成功的试算要重新核对金额。
        reviewPending.current = true;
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
    !addressPending && !addressError && !unapplied && !quoteRecovery ? preview : undefined;
  const quoteExpiresAt = displayQuote?.quoteExpiresAt
    ? Date.parse(displayQuote.quoteExpiresAt)
    : undefined;
  const quoteExpired = Boolean(
    quoteExpiresAt !== undefined && Number.isFinite(quoteExpiresAt) && clock >= quoteExpiresAt,
  );
  const quoteCredentialMissing = Boolean(displayQuote && !displayQuote.quoteToken);
  // 地址 ID 相同不代表正文一致：最终确认内容以本次有效报价中的地址为准，
  // 地址列表正文不同时要求用户明确核对后才能提交。
  const quotedAddressBody = displayQuote ? addressBody(displayQuote.address) : undefined;
  const listedAddressBody = selectedAddress ? addressBody(selectedAddress) : undefined;
  const addressDrift = Boolean(
    displayQuote && listedAddressBody && quotedAddressBody !== listedAddressBody,
  );
  const addressDriftKey = addressDrift ? `${addressId}:${quotedAddressBody}` : undefined;
  const addressUnconfirmed = Boolean(
    addressDriftKey && addressAcknowledged !== addressDriftKey,
  );
  // 地址正文变了就指名道姓说是哪几项，顾客不用逐字比对两段地址。
  const addressDriftFields =
    addressDrift && displayQuote && selectedAddress
      ? ADDRESS_FIELDS.filter(
          ({ key }) =>
            (displayQuote.address[key] ?? "").trim() !== (selectedAddress[key] ?? "").trim(),
        ).map(({ label }) => label)
      : [];
  const quoteBlockReason = quoteExpired
    ? "这次核算已超时，请重新核算并确认最新金额后再提交。"
    : quoteCredentialMissing
      ? "这次没有取到可提交的金额，请重新核算后再确认。"
      : "";
  // 报价变化必须由顾客显式核对，未核对前不开放提交。
  const amountUnconfirmed = Boolean(amountReview && !amountReviewed);
  const subtotalChanged = Boolean(
    amountReview && amountReview.from.subtotalCents !== amountReview.to.subtotalCents,
  );
  const payableChanged = Boolean(
    amountReview && amountReview.from.payableAmountCents !== amountReview.to.payableAmountCents,
  );

  // 报价过期后立即关闭提交，并每秒刷新一次剩余判断，不依赖用户再次操作。
  useEffect(() => {
    const expiry = displayQuote?.quoteExpiresAt;
    if (!expiry) return;
    const at = Date.parse(expiry);
    if (!Number.isFinite(at)) return;
    setClock(Date.now());
    const timer = globalThis.setInterval(() => setClock(Date.now()), 1000);
    return () => globalThis.clearInterval(timer);
  }, [displayQuote?.quoteExpiresAt]);
  const subtotal =
    quote?.lastSubtotal && quote.lastSubtotal.itemsKey === itemsKey
      ? quote.lastSubtotal.cents
      : undefined;
  const issueCode = issue instanceof ApiError ? issue.code : undefined;
  const selectedCoupon = coupons.find(
    (coupon) => coupon.code.toLowerCase() === code.toLowerCase(),
  );
  const quoteBusy = Boolean((request && waiting) || addressPending || quoteRecovery);
  // 结算前所有减免都已计入金额，统一叫「已抵扣优惠」；付款后的金额才叫「实付」。
  const discountTotal = displayQuote
    ? displayQuote.couponDiscountCents + displayQuote.memberDiscountCents
    : 0;
  const locked = placing || quoteRecovery;
  const ready = Boolean(
    displayQuote &&
      displayQuote.quoteToken &&
      !quoteExpired &&
      !addressUnconfirmed &&
      !amountUnconfirmed &&
      !locked &&
      !addingAddress &&
      !unapplied &&
      !addressPending &&
      !addressError,
  );

  // 服务端 409 的原文里有「试算」这类内部说法；面向顾客换成同一件事的日常表达，
  // 并在门槛不足时补上真实的还差金额（服务端不返回差额，前端用券门槛与小计算）。
  const describeOrderError = (error: { message: string; code?: string }) => {
    if (error.code === "QUOTE_CHANGED") {
      return "商品、地址或优惠有变化，我们会显示最新金额，请核对后再提交。";
    }
    if (error.code === "COUPON_MIN_ORDER" && selectedCoupon) {
      const gap =
        subtotal === undefined ? undefined : selectedCoupon.minOrderCents - subtotal;
      return gap !== undefined && gap > 0
        ? `优惠券「${selectedCoupon.title}」满 ${money(selectedCoupon.minOrderCents)} 可用，还差 ${money(gap)}。`
        : `优惠券「${selectedCoupon.title}」满 ${money(selectedCoupon.minOrderCents)} 可用。`;
    }
    return error.message;
  };

  const errorText = addressError
    ? `收货地址刷新失败：${addressError}`
    : quoteRecoveryError ||
      quoteBlockReason ||
      (issue ? message(issue) : orderError ? describeOrderError(orderError) : "");

  const statusReason = quoteRecovery
    ? "正在重新核对地址与商品并核算金额…"
    : addressPending && waiting
      ? "正在更新收货地址并核算金额…"
      : addressPending
        ? "正在更新收货地址…"
        : waiting
          ? "正在核算订单金额…"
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
    // 换券或取消优惠是顾客自己发起的金额变化，不再要求二次核对。
    reviewPending.current = false;
    setAmountReview(undefined);
    setAmountReviewed(false);
    // 取消一张已被服务端拒绝的券后刷新可用券列表，避免已经耗尽/过期的券继续显示为「可用」。
    if (!next && unavailableCoupons.has(previous)) couponResource.reload();
  }

  function chooseAddress(id: number) {
    setAddressChoice(id);
    setAddressAcknowledged(undefined);
    setOrderError(undefined);
    setQuoteRecoveryError("");
    setRecoveryNote("");
    reviewPending.current = false;
    setAmountReview(undefined);
    setAmountReviewed(false);
  }

  async function retryQuote() {
    if (recovering.current || placing || quoteRecovery) return;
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
    // 重新试算后若金额与刚才不同，必须让顾客先核对再提交。
    reviewPending.current = true;
    setAmountReview(undefined);
    setAmountReviewed(false);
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
          setRecoveryNote("原收货地址已不可用，请重新选择收货地址后再核对金额。");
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

  async function postOrder(payload: OrderPayload, key: string, quoteToken?: string) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), ORDER_TIMEOUT_MS);
    try {
      return await api<{ orderNo: string; status: string }>("/orders", {
        method: "POST",
        json: orderBody(payload, key, quoteToken),
        signal: controller.signal,
        // 下单的 401 只由仍有效的结算实例处理；旧会话的迟到 401 不得触发全局退出。
        manualAuth: true,
      });
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  async function submit() {
    if (!request || !ready || submitting.current || !displayQuote) return;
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
    const attemptId = newAttemptId();
    const attempt: PendingSubmission = {
      key: submissionKey,
      userId,
      attemptId,
      payload,
      createdAt: new Date().toISOString(),
      snapshot: snapshotFromQuote(displayQuote),
    };
    const generation = sessionGeneration;
    // 只有仍挂载、仍属于同一登录会话，且记录未被后续尝试覆盖/清除的响应才能改动界面或存储。
    const current = () => active.current && isSessionCurrent(generation);
    const ownsRecord = () => pendingSubmissionBelongsTo(submissionKey, userId, attemptId);
    // 在请求发出前持久化，页面刷新、登录回跳或浏览器崩溃后仍能找回同一标识与原提交参数。
    // 标记在提交尝试后即被消费：后退、刷新或复制链接不再被当成刚发起的新购买。
    clearCheckoutBegin(submissionKey);
    writePendingSubmission(attempt);
    try {
      const order = await postOrder(payload, submissionKey, displayQuote.quoteToken);
      if (current()) {
        if (ownsRecord()) clearPendingSubmission(submissionKey, userId);
        clearCheckoutBegin(submissionKey);
        clearCheckoutResume(submissionKey, userId);
        onConfirmed(order.orderNo);
      }
    } catch (error) {
      if (isAmbiguousFailure(error)) {
        const text = ambiguousFailureMessage(error);
        const unauthorized = error instanceof ApiError && error.status === 401;
        const saved = { ...attempt, lastError: text };
        // 只更新仍属于本次尝试的记录；已被新实例确认清除或已被新尝试覆盖时不得重建。
        if (ownsRecord()) {
          writePendingSubmission(saved);
          if (unauthorized) markCheckoutResume(submissionKey, userId);
        }
        if (current()) onAmbiguous(saved, unauthorized ? "auth" : "ambiguous");
      } else {
        const code = error instanceof ApiError ? error.code : undefined;
        if (code === "SUBMISSION_CONFLICT") {
          // 同标识已有原订单（或原请求正在补交）：保持标识，交给只读查询去打开它。
          if (current()) onConflict(attempt);
          return;
        }
        // 明确失败时服务端事务已经回滚；只有记录仍属于本次尝试时才清除它。
        if (ownsRecord()) clearPendingSubmission(submissionKey, userId);
        if (!current()) return;
        setOrderError({ message: message(error), code });
        // 报价变化可能来自购物袋件数或地址正文：同步刷新展示数据，避免金额已更新
        // 但地址/件数仍停留在旧值。
        if (code === "QUOTE_CHANGED") {
          void addresses.reload();
          if (!isDirect) void cart.reload();
        }
        setQuote(undefined);
        quoteSeq.current++;
        reviewPending.current = true;
        setAmountReview(undefined);
        setAmountReviewed(false);
        revise((value) => value + 1);
      }
    } finally {
      submitting.current = false;
      if (active.current) setPlacing(false);
    }
  }

  const primaryAction = () => void submit();
  const primaryLabel = placing
    ? "正在提交…"
    : quoteBlockReason
      ? "请重新核算金额"
      : addressUnconfirmed
        ? "请先确认收货信息"
        : amountUnconfirmed
          ? "请先核对最新金额"
          : quoteRecovery || waiting || addressPending
            ? "正在核算金额…"
            : "提交订单";
  const primaryDisabled = !ready;

  if (!isDirect && (cart.loading || cart.error)) {
    return (
      <div className="lm-checkout-main chk-main">
        {resume && (
          <SubmissionQueryPanel
            submissionKey={submissionKey}
            lookup={lookup}
            onQuery={onQuerySubmission}
            loginHref={loginHref}
          />
        )}
        {cart.error ? (
          <section className="chk-state" aria-labelledby="chk-cart-failed-title">
            <h2 id="chk-cart-failed-title">购物袋暂时无法读取</h2>
            <p>
              结算范围来自购物袋中已勾选的商品，读到商品后才能核算金额。购物袋里的内容仍保存在账户中，重新读取即可继续。
            </p>
            <Feedback error={cart.error} />
            <div className="lm-actions">
              <button className="lm-btn primary" type="button" onClick={() => void cart.reload()}>
                重新读取购物袋
              </button>
              <Link className="lm-btn" to="/cart">
                返回购物袋
              </Link>
            </div>
          </section>
        ) : (
          <p className="chk-loading" role="status">
            正在读取购物袋…
          </p>
        )}
      </div>
    );
  }

  if (!isDirect && (!cartItemIds || !cartItemIds.length || cartItemIds.length > 100)) {
    let title = "没有待结算的商品";
    let hint = "请回到购物袋，勾选要购买的可购商品。";
    if (resume) {
      title = "原购物袋商品已变化";
      hint =
        "原提交中的购物袋商品已移除、取消勾选或库存不足，无法按原范围自动恢复。请返回购物袋重新确认；原提交仍可通过订单恢复查询。";
    } else if (cartItemIds === null) {
      title = "指定商品无法全部结算";
      hint = "结算链接中的商品可能已移除、取消勾选或库存不足，请回购物袋重新确认后再结算。";
    } else if (cartItemIds && cartItemIds.length > 100) {
      title = "超出单笔订单商品条目限制";
      hint = "单笔订单最多选购 100 个商品条目，请回到购物袋分开结算。";
    }
    return (
      <>
        {resume && (
          <SubmissionQueryPanel
            submissionKey={submissionKey}
            lookup={lookup}
            onQuery={onQuerySubmission}
            loginHref={loginHref}
          />
        )}
        <Empty title={title}>
          <p>{hint}</p>
          <div className="lm-actions">
            <Link className="lm-btn primary" to="/cart">
              返回购物袋
            </Link>
          </div>
        </Empty>
      </>
    );
  }

  const recoveryActions = errorText || recoveryNote ? (
    <div className="chk-recovery-box">
      {errorText && <Feedback error={errorText} />}
      {recoveryNote && (
        <p className="chk-note" role="status">
          {recoveryNote}
        </p>
      )}
      <div className="lm-actions">
        {(addressError || issue || quoteRecoveryError || orderError || quoteBlockReason) && (
          <button
            className="lm-btn compact"
            type="button"
            disabled={quoteRecovery || placing}
            onClick={() => void retryQuote()}
          >
            {addressError ? "重新获取地址并核对" : "重新核算金额"}
          </button>
        )}
        {code && (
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

  const addressDriftNotice = addressUnconfirmed && displayQuote ? (
    <div className="chk-drift lm-addr-drift" role="alert">
      <strong>收货地址已更新，请重新确认</strong>
      <p>
        地址列表里的内容与刚才核对的不一致
        {addressDriftFields.length ? `，变化的是：${addressDriftFields.join("、")}` : ""}。
        请核对上面的收货人、电话和完整地址后再确认提交，提交时会以这里显示的地址为准。
      </p>
      <button
        className="lm-btn compact"
        type="button"
        disabled={locked}
        onClick={() => {
          setAddressAcknowledged(addressDriftKey ?? "");
          setOrderError(undefined);
          void addresses.reload();
        }}
      >
        我已核对最新收货信息
      </button>
    </div>
  ) : null;

  // 报价变化是独立于地址变化的核对：金额变了就要先说清楚是哪一项、从多少变到多少。
  const amountReviewNotice = amountUnconfirmed && amountReview ? (
    <div className="chk-review" role="alert">
      <strong>金额已更新，请核对新金额</strong>
      <dl className="chk-review-list">
        {subtotalChanged && (
          <div>
            <dt>商品小计</dt>
            <dd>
              <span className="chk-review-old">{money(amountReview.from.subtotalCents)}</span>
              <span aria-hidden="true"> → </span>
              <strong>{money(amountReview.to.subtotalCents)}</strong>
            </dd>
          </div>
        )}
        {payableChanged && (
          <div>
            <dt>应付金额</dt>
            <dd>
              <span className="chk-review-old">{money(amountReview.from.payableAmountCents)}</span>
              <span aria-hidden="true"> → </span>
              <strong>{money(amountReview.to.payableAmountCents)}</strong>
            </dd>
          </div>
        )}
      </dl>
      <p>
        这次金额和上次不同，可能来自商品、库存、地址或优惠的调整（旧金额已划掉）。
        核对后才能继续提交。
      </p>
      <button
        className="lm-btn compact"
        type="button"
        disabled={locked}
        onClick={() => {
          setAmountReviewed(true);
          setOrderError(undefined);
        }}
      >
        我已核对新金额
      </button>
    </div>
  ) : null;

  return (
    <div className="lm-commerce-grid chk-grid">
      <div className="lm-checkout-main chk-main">
        {resume && (
          <SubmissionQueryPanel
            submissionKey={submissionKey}
            lookup={lookup}
            onQuery={onQuerySubmission}
            loginHref={loginHref}
          />
        )}

        {resume && (
          <section className="lm-resume-context chk-resume" aria-labelledby="checkout-resume-heading">
            <strong id="checkout-resume-heading">正在继续一次未确认的提交</strong>
            <p>
              本次提交编号保持不变。下面显示的商品、地址与金额是刚刚重新核算的结果；
              原提交内容只作只读对照，不会自动替代当前内容。
            </p>
            <details>
              <summary>查看原提交记录（只读）</summary>
              <SubmissionSummary pending={resume} />
            </details>
          </section>
        )}

        <section className="chk-sec" aria-labelledby="checkout-address-heading">
          <header className="chk-sec-head">
            <h2 id="checkout-address-heading">
              <span className="chk-step" aria-hidden="true">01</span>
              收货地址
            </h2>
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
            <p className="chk-status" role="status">
              正在同步最新收货地址…
            </p>
          )}

          {addressList?.length ? (
            <fieldset
              className="chk-addr-list"
              aria-labelledby="checkout-address-heading"
              disabled={locked}
            >
              {addressList.map((address) => (
                <label className="chk-addr lm-addr-option" key={address.id}>
                  <input
                    type="radio"
                    name="checkout-address"
                    checked={addressId === address.id}
                    onChange={() => chooseAddress(address.id)}
                  />
                  <span className="chk-addr-copy">
                    <span className="chk-addr-top">
                      <strong>{address.recipientName}</strong>
                      <span>{address.phone}</span>
                      {Boolean(address.isDefault) && <small className="lm-tag">默认地址</small>}
                    </span>
                    <span className="chk-addr-detail">
                      {address.province} {address.city} {address.district} {address.detail}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : (
            addressList && (
              <p className="chk-note-box">还没有收货地址，请先新增地址，才能核算费用。</p>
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

        <section
          className="chk-sec"
          aria-labelledby="checkout-products-heading"
          aria-busy={waiting || addressPending || quoteRecovery}
        >
          <header className="chk-sec-head">
            <h2 id="checkout-products-heading">
              <span className="chk-step" aria-hidden="true">02</span>
              商品确认
            </h2>
            <p className="chk-sec-meta">
              {isDirect ? "立即购买，不改动购物袋" : "以下为购物袋中已勾选的可购商品"}
            </p>
          </header>

          {preview ? (
            <ul className="chk-items lm-checkout-items">
              {preview.items.map((item, index) => (
                <li key={item.cartItemId ?? item.skuId}>
                  <Link
                    className="chk-item-thumb"
                    to={`/products/${item.productId}`}
                    tabIndex={-1}
                    aria-hidden="true"
                  >
                    <ProductPhoto product={{ coverUrl: item.coverUrl }} selected={item.specSummary} eager={index < 3} />
                  </Link>
                  <div className="chk-item-copy">
                    <Link className="chk-item-name" to={`/products/${item.productId}`}>
                      {item.title}
                    </Link>
                    <p className="chk-item-spec">{item.specSummary}</p>
                  </div>
                  <p className="chk-item-math">
                    {money(item.priceCents)} × {number(item.quantity)}
                  </p>
                  <strong className="chk-item-sub">{money(item.subtotalCents)}</strong>
                </li>
              ))}
            </ul>
          ) : waiting ? (
            <ResourceState loading />
          ) : (
            <p className="chk-note-box">
              {issue ? "核算完成后显示最新的商品明细。" : "选择收货地址后显示待购商品明细。"}
            </p>
          )}
        </section>

        <section className="chk-sec" aria-labelledby="checkout-offers-heading">
          <header className="chk-sec-head">
            <h2 id="checkout-offers-heading">
              <span className="chk-step" aria-hidden="true">03</span>
              优惠券与备注
            </h2>
            <p className="chk-sec-meta">券是否抵扣，以费用明细为准</p>
          </header>

          {coupons.length > 0 && (
            <ul className="chk-coupons">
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
                  ? quoteBusy
                    ? "正在核算本单优惠…"
                    : applied && displayQuote
                      ? `已使用 · 已抵扣 ${money(displayQuote.couponDiscountCents)}`
                      : issueCode === "COUPON_MIN_ORDER"
                        ? subtotal !== undefined
                          ? `未抵扣 · 还差 ${money(coupon.minOrderCents - subtotal)}`
                          : `未抵扣 · 满 ${money(coupon.minOrderCents)} 可用`
                        : errorText
                          ? "未抵扣 · 本单金额尚未核算"
                          : displayQuote
                            ? "未抵扣 · 本单未使用该券"
                            : "未抵扣 · 请先补全收货地址"
                  : unavailable
                    ? "当前不可用 · 可能已过期或用完"
                    : eligible && subtotal !== undefined
                      ? `可用 · 预计优惠 ${money(saving)}`
                      : subtotal === undefined
                        ? "核算后核对门槛"
                        : `还差 ${money(coupon.minOrderCents - subtotal)}`;
                return (
                  <li key={coupon.code}>
                    <button
                      className="chk-coupon"
                      type="button"
                      aria-pressed={applying}
                      disabled={locked || (!applying && (!eligible || unavailable))}
                      onClick={() => applyCode(applying ? "" : coupon.code)}
                    >
                      <span className="chk-coupon-mark">
                        {couponValue(coupon)}
                        {coupon.maxDiscountCents !== null && (
                          <small className="chk-coupon-cap">
                            {" "}
                            · 最高减 {money(coupon.maxDiscountCents)}
                          </small>
                        )}
                      </span>
                      <span className="chk-coupon-main">
                        <strong>{coupon.title}</strong>
                        <small>
                          {coupon.minOrderCents ? `满 ${money(coupon.minOrderCents)} 可用` : "无金额门槛"}
                          {" · "}有效至 {date(coupon.endsAt)}
                        </small>
                      </span>
                      <small className="chk-coupon-state">{stateText}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <form
            className="chk-code lm-code-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked && unapplied && draft.trim()) applyCode(draft);
            }}
          >
            <label className="lm-field chk-code-field">
              <span>
                优惠码 <small className="lm-muted">选填</small>
              </span>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={40}
                placeholder="输入优惠码，如 WELCOME20"
                disabled={locked}
              />
            </label>
            <button
              className="lm-btn chk-code-apply"
              type="submit"
              disabled={locked || !unapplied || !draft.trim()}
            >
              使用
            </button>
            {(draft || code) && (
              <button
                className="lm-btn chk-code-clear"
                type="button"
                disabled={locked}
                onClick={() => applyCode("")}
              >
                清除
              </button>
            )}
          </form>

          <details className="chk-remark lm-remark-details">
            <summary>
              买家备注 <small className="lm-muted">选填{remark && ` · 已填写 ${number(remark.length)} 字`}</small>
            </summary>
            <label className="lm-field chk-remark-field">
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
      </div>

      <aside
        className="chk-aside"
        aria-labelledby="checkout-summary-heading"
        aria-busy={waiting || addressPending || quoteRecovery || placing}
      >
        <section className="chk-sec chk-sec-cost" aria-labelledby="checkout-summary-heading">
          <header className="chk-sec-head">
            <h2 id="checkout-summary-heading">
              <span className="chk-step" aria-hidden="true">04</span>
              费用明细
            </h2>
          </header>
          <dl className="chk-cost">
            <div>
              <dt>商品小计</dt>
              <dd>{displayQuote ? money(displayQuote.subtotalCents) : "—"}</dd>
            </div>
            <div>
              <dt>优惠券抵扣</dt>
              <dd>
                {displayQuote
                  ? money(-displayQuote.couponDiscountCents || 0)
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
            <div className="chk-cost-total">
              <dt>应付金额</dt>
              <dd className="lm-price" aria-live="polite" aria-atomic="true">
                {displayQuote ? (
                  <>
                    <span className="lm-sr-only">应付金额 </span>
                    {money(displayQuote.payableAmountCents)}
                  </>
                ) : waiting || addressPending || quoteRecovery ? (
                  "核算中…"
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
          <p className="chk-note">
            {displayQuote
              ? discountTotal > 0
                ? `已抵扣优惠合计 ${money(discountTotal)}，已计入应付金额。`
                : "暂无已抵扣优惠，请核对订单金额。"
              : "请核对订单金额。"}
          </p>
        </section>

        <section className="chk-sec chk-sec-confirm" aria-labelledby="checkout-confirm-heading">
          <header className="chk-sec-head">
            <h2 id="checkout-confirm-heading">
              <span className="chk-step" aria-hidden="true">05</span>
              最终核对
            </h2>
          </header>

          <div className="chk-confirm">
            <p className="chk-confirm-label">送至</p>
            <AddressConfirmation address={displayQuote?.address} />
          </div>

          <p className="chk-note">
            请核对订单金额。如地址、商品或金额有变化，我们会请你重新确认。
          </p>
          {addressDriftNotice}
          {amountReviewNotice}
          {recoveryActions}

          <button
            className="lm-btn primary chk-submit lm-summary-submit"
            type="button"
            disabled={primaryDisabled}
            onClick={primaryAction}
          >
            {primaryLabel}
          </button>

          {!placing && !errorText && statusReason && (
            <p className="chk-note" role="status">
              {statusReason}
            </p>
          )}
        </section>
      </aside>

      <div className="lm-checkout-sticky chk-sticky" aria-label="结算金额与提交">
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
              {errorText
                ? "金额待核对"
                : quoteRecovery || addressPending || waiting
                  ? "核算中"
                  : !addressId
                    ? "缺收货地址"
                    : unapplied
                      ? "待确认优惠码"
                      : "应付金额"}
            </span>
            <strong className="lm-price" aria-live="polite" aria-atomic="true">
              {displayQuote ? (
                <>
                  <span className="lm-sr-only">应付金额 </span>
                  {money(displayQuote.payableAmountCents)}
                </>
              ) : quoteRecovery || addressPending || waiting ? (
                "正在重新核算…"
              ) : (
                "—"
              )}
            </strong>
            <small>
              {displayQuote && displayQuote.couponDiscountCents > 0
                ? `已抵扣 ${money(displayQuote.couponDiscountCents)} · ${showBreakdown ? "收起明细" : "费用明细"}`
                : showBreakdown
                  ? "收起明细"
                  : "费用明细"}
              <ChevronDown
                size={13}
                aria-hidden="true"
                className={showBreakdown ? "chk-caret is-open" : "chk-caret"}
              />
            </small>
          </button>
          <button
            className="lm-btn primary lm-sticky-submit chk-sticky-submit"
            type="button"
            disabled={primaryDisabled}
            onClick={primaryAction}
          >
            {primaryLabel}
          </button>
        </div>

        {displayQuote && (
          <p className="lm-sticky-address">
            <span>送至</span> {displayQuote.address.recipientName} · {displayQuote.address.phone} ·{" "}
            {displayQuote.address.province} {displayQuote.address.city} {displayQuote.address.district}{" "}
            {displayQuote.address.detail}
          </p>
        )}

        {!showBreakdown &&
          (statusReason || recoveryActions || addressDriftNotice || amountReviewNotice) && (
            <div
              className={
                errorText || recoveryNote || addressDriftNotice
                  ? "lm-sticky-reason is-error"
                  : "lm-sticky-reason"
              }
              role={errorText || recoveryNote || addressDriftNotice ? "alert" : "status"}
            >
              {amountReviewNotice ||
                recoveryActions ||
                addressDriftNotice || <p className="lm-sticky-reason-text">{statusReason}</p>}
            </div>
          )}

        {showBreakdown && (
          <div id="checkout-sticky-panel" className="lm-sticky-panel">
            <dl className="chk-cost">
              <div>
                <dt>商品小计</dt>
                <dd>{displayQuote ? money(displayQuote.subtotalCents) : "—"}</dd>
              </div>
              <div>
                <dt>优惠券抵扣</dt>
                <dd>
                  {displayQuote
                    ? money(-displayQuote.couponDiscountCents || 0)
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
            <p className="chk-confirm-label">送至</p>
            <AddressConfirmation address={displayQuote?.address} />
            {addressDriftNotice}
            {amountReviewNotice}
            {recoveryActions}
            {!errorText && statusReason && (
              <p className="chk-note" role="status">
                {statusReason}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CheckoutSession({
  urlMode,
  submissionKey,
  newlyCreated,
  onNewSubmission,
}: {
  urlMode: CheckoutMode | null;
  submissionKey: string;
  newlyCreated: boolean;
  onNewSubmission: () => void;
}) {
  const { user, couponResource, refreshCart, loginHref } = useStore();
  const navigate = useNavigate();
  const userId = user!.id;
  const [initial] = useState(() => {
    const owners = pendingOwners(submissionKey);
    const own = readPendingSubmission(submissionKey, userId);
    const fresh = newlyCreated || isCheckoutBegin(submissionKey, userId);
    const resume = shouldResumeCheckout(submissionKey, userId);
    const recovery = !newlyCreated && (Boolean(own) || owners.length > 0 || !fresh);
    return {
      owners,
      own,
      resume,
      recovery,
      autoQuery:
        recovery &&
        (!own || owners.some((owner) => owner !== userId) || resume),
    };
  });
  const [pending, setPending] = useState<PendingSubmission | undefined>(initial.own);
  const [stage, setStage] = useState<"recovery" | "checkout">(
    initial.recovery ? "recovery" : "checkout",
  );
  const [lookup, setLookup] = useState<LookupState>(() =>
    initial.autoQuery ? { status: "checking" } : { status: "idle" },
  );
  const active = useRef(true);
  const lookupSeq = useRef(0);
  const lookupAbort = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      lookupSeq.current++;
      lookupAbort.current?.abort();
    };
  }, []);

  // 只在真正进入试算时把「刚发起」标记绑定到当前账户；恢复和只读查单不消费它。
  useEffect(() => {
    if (stage === "checkout") claimCheckoutBegin(submissionKey, userId);
  }, [stage, submissionKey, userId]);

  const querySubmission = useCallback(async () => {
    const seq = ++lookupSeq.current;
    lookupAbort.current?.abort();
    const controller = new AbortController();
    lookupAbort.current = controller;
    const timer = globalThis.setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
    try {
      const result = await api<SubmissionLookup>(
        `/orders/submissions/${encodeURIComponent(submissionKey)}`,
        // 只读查询的 401 只在当前恢复界面处理，避免旧实例迟到的 401 注销另一个账户。
        { signal: controller.signal, manualAuth: true },
      );
      if (!active.current || lookupSeq.current !== seq) return;
      clearCheckoutResume(submissionKey, userId);
      if (result.found && result.orderNo) {
        // 结果已确认：只清除当前账户的恢复记录，另一个账户的记录不受影响。
        clearPendingSubmission(submissionKey, userId);
        clearCheckoutBegin(submissionKey);
        setPending(undefined);
        navigate(`/orders/${result.orderNo}`, { replace: true });
        // 购物袋数量刷新独立于跳转；即使刷新失败或很慢，订单详情仍会立即打开。
        // 该刷新自行处理认证错误：旧会话迟到的 401 不会注销当前账户。
        void refreshCart();
        return;
      }
      setLookup({ status: "missing", checkedAt: new Date().toISOString() });
    } catch (error) {
      // 离开页面、被新查询取代或账户实例已卸载时，旧响应不得写恢复记录或改变界面。
      if (!active.current || lookupSeq.current !== seq) return;
      const unauthorized = error instanceof ApiError && error.status === 401;
      if (unauthorized) markCheckoutResume(submissionKey, userId);
      if (unauthorized) {
        setLookup({
          status: "error",
          text: `登录状态已失效，${UNCONFIRMED_ORDER_AUTH}`,
          auth: true,
        });
      } else {
        setLookup({
          status: "error",
          text: controller.signal.aborted
            ? "查询订单提交结果超时，请检查网络后重试。"
            : error instanceof ApiError
              ? `查询订单提交结果失败：${message(error)}`
              : "查询订单提交结果失败，请检查网络后重试。",
          auth: false,
        });
      }
    } finally {
      globalThis.clearTimeout(timer);
      if (lookupAbort.current === controller) lookupAbort.current = undefined;
    }
  }, [navigate, refreshCart, submissionKey, userId]);

  useEffect(() => {
    if (lookup.status === "checking") void querySubmission();
  }, [lookup.status, querySubmission]);

  const effectiveMode = useMemo<CheckoutMode | null>(() => {
    if (pending?.payload.kind === "direct") {
      return { kind: "direct", skuId: pending.payload.skuId, quantity: pending.payload.quantity };
    }
    if (pending?.payload.kind === "cart") {
      return { kind: "cart", requested: pending.payload.cartItemIds };
    }
    return urlMode;
  }, [pending, urlMode]);

  // 「继续购买」只在当前一次查询明确返回无记录后开放；查询中、失败或 401 只提供重试/登录。
  const canContinue = Boolean(pending && effectiveMode && lookup.status === "missing");

  function handleContinue() {
    if (!pending || !effectiveMode) return;
    clearCheckoutResume(submissionKey, userId);
    setStage("checkout");
    // 地址与购物袋由重新挂载的结算内容按最新服务端数据加载；优惠券列表在此主动刷新。
    void couponResource.reload();
  }

  function handleEndRecovery() {
    clearPendingSubmission(submissionKey, userId);
    clearCheckoutBegin(submissionKey);
    clearCheckoutResume(submissionKey, userId);
    navigate("/cart");
  }

  function handleAmbiguous(attempt: PendingSubmission, reason: "ambiguous" | "auth") {
    setPending(attempt);
    // 401 是当前会话真实失效：保留原记录与结算链接，直接给出重新登录入口。
    // 网络/超时/5xx 仍停留在待确认，由用户决定查询或继续购买。
    setLookup(
      reason === "auth"
        ? {
            status: "error",
            text: `登录状态已失效，${UNCONFIRMED_ORDER_AUTH}`,
            auth: true,
          }
        : { status: "idle" },
    );
    setStage("recovery");
  }

  function handleConflict(attempt: PendingSubmission) {
    setPending(attempt);
    setStage("recovery");
    setLookup({ status: "checking" });
  }

  function handleConfirmed(orderNo: string) {
    if (!active.current) return;
    // 待确认记录已由仍持有该次尝试的结算内容在确认归属后清除；这里不再按标识盲删，
    // 避免清除查询期间另一个实例写入的新记录。
    clearCheckoutBegin(submissionKey);
    clearCheckoutResume(submissionKey, userId);
    navigate(`/orders/${orderNo}`, { replace: true });
    // 购物袋刷新只更新角标：不等待、不重试；失败、超时或挂起都不阻塞已确认订单打开，
    // 认证错误由刷新自身按当前会话判断，迟到响应不会注销当前账户。
    void refreshCart();
  }

  if (stage === "recovery") {
    const title =
      lookup.status === "checking"
        ? "正在确认订单提交结果"
        : lookup.status === "missing"
          ? "暂未查到订单"
          : lookup.status === "error"
            ? "提交结果尚未确认"
            : "订单提交结果待确认";
    const queryLabel =
      lookup.status === "missing"
        ? "再次查询"
        : lookup.status === "error"
          ? "重新查询"
          : "确认提交结果";
    return (
      <section className="chk-recovery lm-recovery-card" aria-labelledby="checkout-recovery-heading">
        <header className="chk-recovery-head">
          <p className="chk-eyebrow">订单恢复 · 只读查询</p>
          <h2 id="checkout-recovery-heading">{title}</h2>
          <p className="chk-recovery-meta">
            本次提交编号 <code>{submissionKey}</code>
          </p>
        </header>

        <p className="chk-recovery-lead">
          查询只读取已经生成的订单，<strong>不会重复下单</strong>，也不会改动购物袋、库存或优惠券。
        </p>

        {lookup.status === "checking" && (
          <p className="chk-recovery-status" role="status" aria-live="polite">
            正在查询这次提交是否已生成订单，查到就自动打开原订单…
          </p>
        )}
        {lookup.status === "idle" && (
          <div className="chk-pending" role="group" aria-label="订单提交结果待确认">
            <strong>{pending?.lastError || UNCONFIRMED_ORDER}</strong>
            <p>
              点击查询只会确认同一提交编号是否已生成订单。找到就打开原订单；查不到时可以再次查询，
              也可以选择继续购买，从最新的购物袋、地址和优惠重新核算金额。
            </p>
          </div>
        )}
        {lookup.status === "error" && (
          <Feedback
            error={
              lookup.text ||
              "查询订单提交结果失败，请检查网络后重试。原提交编号与记录已保留。"
            }
          />
        )}
        {lookup.status === "missing" && (
          <div className="chk-missing" role="status" aria-live="polite">
            <strong>暂未查到订单</strong>
            <p>
              暂时没有查到这次提交的订单。如果原提交仍在处理中，可以稍后再查；订单一经生成，
              查询会直接打开它。继续购买不会重复提交原订单，但会先刷新商品、地址与优惠，重新核算金额。
            </p>
          </div>
        )}

        {pending ? (
          <details className="chk-recovery-summary lm-recovery-summary-box">
            <summary>原提交记录（只读）</summary>
            <SubmissionSummary pending={pending} />
          </details>
        ) : (
          <p className="chk-note-box">
            本账户没有保存这次提交的原商品、地址或优惠信息。
            {initial.owners.some((owner) => owner !== userId)
              ? " 这次提交编号的记录属于另一个账户，本页面不会读取或清除它。"
              : " 为避免把现在的购物袋或默认地址当成原购买内容，这里不会自动载入新的金额。"}
          </p>
        )}

        <div className="lm-actions chk-recovery-actions lm-recovery-actions">
          {lookup.status !== "checking" && (
            <button
              className="lm-btn primary"
              type="button"
              onClick={() => setLookup({ status: "checking" })}
            >
              {queryLabel}
            </button>
          )}
          {lookup.status === "error" && lookup.auth && (
            <Link className="lm-btn" to={loginHref}>
              重新登录并继续查询
            </Link>
          )}
          {canContinue && (
            <button className="lm-btn" type="button" onClick={handleContinue}>
              继续购买并重新核算
            </button>
          )}
          {!pending && (
            <button className="lm-btn" type="button" onClick={onNewSubmission}>
              开始新的购买
            </button>
          )}
          {!pending && (
            <Link className="lm-btn" to="/cart">
              返回购物袋重新选购
            </Link>
          )}
          <button className="lm-btn" type="button" onClick={handleEndRecovery}>
            结束本次恢复
          </button>
        </div>

        <p className="chk-note">
          查询只读取已经生成的订单，不会重新提交原订单。如发现同一提交编号已有订单，会直接打开它，
          不会更换编号重复下单。
        </p>
      </section>
    );
  }

  if (!effectiveMode) {
    return (
      <Empty title="无法识别原购买范围">
        <p>
          这次提交没有可用的商品信息，查询仍可通过原结算链接进行；如需继续购物，请返回购物袋重新选择商品。
        </p>
        <div className="lm-actions">
          <Link className="lm-btn primary" to="/cart">
            返回购物袋
          </Link>
          <button
            className="lm-btn"
            type="button"
            onClick={() => {
              clearPendingSubmission(submissionKey, userId);
              clearCheckoutBegin(submissionKey);
              clearCheckoutResume(submissionKey, userId);
              onNewSubmission();
            }}
          >
            开始新的购买
          </button>
        </div>
      </Empty>
    );
  }

  return (
    <CheckoutContents
      key={`${effectiveMode.kind}:${effectiveMode.kind === "direct" ? `${effectiveMode.skuId}:${effectiveMode.quantity}` : effectiveMode.requested?.join(",") ?? "all"}:${pending ? "resume" : "fresh"}`}
      mode={effectiveMode}
      submissionKey={submissionKey}
      resume={pending}
      lookup={lookup}
      onQuerySubmission={() => setLookup({ status: "checking" })}
      loginHref={loginHref}
      onAmbiguous={handleAmbiguous}
      onConflict={handleConflict}
      onConfirmed={handleConfirmed}
    />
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
  const newlyCreated = !validSubmission;

  // 直接打开 /checkout 时补一个稳定标识；刷新页面会复用 URL 中的同一个值。
  useEffect(() => {
    if (validSubmission) return;
    markCheckoutBegin(submissionKey, user?.id);
    setParams(
      (existing) => {
        const next = new URLSearchParams(existing);
        next.set("submission", submissionKey);
        return next;
      },
      { replace: true },
    );
  }, [submissionKey, setParams, user?.id, validSubmission]);

  const urlMode = useMemo<CheckoutMode | null>(() => {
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

  function beginNewSubmission() {
    // 不删除旧标识的恢复记录：另一笔购买使用新标识，原链接仍可继续查询原订单。
    const next = newSubmissionKey();
    markCheckoutBegin(next, user?.id);
    setParams(
      (existing) => {
        const query = new URLSearchParams(existing);
        query.set("submission", next);
        return query;
      },
      { replace: true },
    );
  }

  return (
    <div className="lm-container lm-page lm-commerce lm-checkout-page chk-page">
      <Link className="lm-back-link" to="/cart">
        <ArrowLeft size={15} aria-hidden="true" /> 返回购物袋
      </Link>
      <header className="lm-page-head">
        <div>
          <h1>确认订单</h1>
        </div>
      </header>
      {newlyCreated && urlMode === null ? (
        <Empty title="无法识别待结算商品">
          <p>结算链接无效，请回到购物袋或商品详情重新选择商品。</p>
          <Link className="lm-btn primary" to="/cart">
            返回购物袋
          </Link>
        </Empty>
      ) : (
        <CheckoutSession
          key={`${user?.id}:${submissionKey}`}
          urlMode={urlMode}
          submissionKey={submissionKey}
          newlyCreated={newlyCreated}
          onNewSubmission={beginNewSubmission}
        />
      )}
    </div>
  );
}
