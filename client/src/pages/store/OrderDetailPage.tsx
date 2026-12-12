import {
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  CircleX,
  Clock,
  Info,
  Package,
  RefreshCw,
  Truck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, message, useAction, useResource } from "../../lib/api";
import { countdown, date, money, number, orderStatus } from "../../lib/format";
import { CopyOrderNo, ConfirmReceipt } from "./OrderControls";
import {
  orderAmountLabel,
  orderNextSteps,
  paymentDeadline,
  unreviewedCount,
  useExpiryRefresh,
  useOrderClock,
  useOrderResource,
} from "./OrderData";
import type { MailType, OrderDetail, OrderItem, OrderMail } from "./OrderData";
import { OrderReview } from "./OrderReview";
import { useStore } from "./StoreContext";
import { ConfirmButton, Feedback, Modal, ResourceState } from "./StoreUI";
import { ProductPhoto } from "../../components/ProductPhoto";

const statusDetails = {
  PENDING_PAYMENT: { icon: Clock, description: "订单已提交，商品库存已为这笔订单保留。" },
  PAID: { icon: Package, description: "已收到付款，商家正在准备发货。" },
  SHIPPED: { icon: Truck, description: "商品已发出，收到后请确认收货。" },
  COMPLETED: { icon: CircleCheck, description: "您已确认收货，可为订单商品发表评价。" },
  CANCELLED: { icon: CircleX, description: "该订单已关闭。" },
};

const mailTypes: Record<MailType, string> = {
  PAYMENT_RECEIPT: "付款回执",
  SHIPMENT_CONFIRM: "发货确认",
  DELIVERY_CONFIRM: "收货确认",
};
const mailStatuses: Record<OrderMail["status"], string> = {
  SENT: "已发送",
  MOCKED: "本地预览",
  FAILED: "投递未成功",
};
const operatorLabels = { CUSTOMER: "顾客", STAFF: "商家", ADMIN: "商家", SYSTEM: "系统" };
type Operation = "pay" | "cancel" | "confirm-delivery";
const successes: Record<Operation, string> = {
  pay: "模拟付款成功。",
  cancel: "订单已取消，库存与券名额已回滚。",
  "confirm-delivery": "已确认收货，可评价本订单中的商品。",
};

function EmailPreview({
  orderPath,
  type,
  onClose,
}: {
  orderPath: string;
  type: MailType;
  onClose: () => void;
}) {
  const preview = useResource<OrderMail & { html: string }>(`${orderPath}/emails/${type}`);
  const email = preview.data;
  return (
    <Modal title={`邮件回执 · ${mailTypes[type]}`} onClose={onClose}>
      <ResourceState loading={preview.loading} error={preview.error} retry={preview.reload} />
      {email && (
        <div className="acc-mail-preview">
          <strong>{email.subject}</strong>
          <p className="lm-muted">
            {mailStatuses[email.status]} · {date(email.sentAt ?? email.createdAt)}
          </p>
          <iframe
            title={`${email.subject} · 邮件正文`}
            srcDoc={email.html}
            sandbox=""
            referrerPolicy="no-referrer"
          />
        </div>
      )}
    </Modal>
  );
}

/**
 * 第一屏：现在是什么状态、应付或实付多少、下一步做什么。
 * 待付款时整块就是模拟收银台，并在顶部说明课程演示性质。
 */
function OrderProgress({
  order,
  serverExpired,
  busy,
  refresh,
  operate,
}: {
  order: OrderDetail;
  serverExpired: boolean;
  busy: boolean;
  refresh: () => Promise<void>;
  operate: (operation: Operation) => void;
}) {
  const deadline = serverExpired ? 0 : paymentDeadline(order);
  const now = useOrderClock(deadline);
  const pending = order.status === "PENDING_PAYMENT";
  const expired = pending && (serverExpired || deadline <= now);
  useExpiryRefresh(expired, refresh);
  const { icon: StatusIcon, description } = statusDetails[order.status];
  const unreviewed = unreviewedCount(order);
  const next = pending && expired
    ? "支付已超时，系统将自动取消订单。"
    : unreviewed > 0
      ? `为下方 ${number(unreviewed)} 件商品写评价。`
      : order.status === "COMPLETED"
        ? "本订单已结束，历史记录可随时回看。"
        : orderNextSteps[order.status];

  return (
    <section
      className="acc-hero"
      data-status={order.status}
      aria-labelledby="store-cashier-heading"
    >
      {pending && (
        <p className="acc-hero-tag">
          <Info size={14} aria-hidden="true" />
          模拟收银台 · 课程演示环境，付款不会产生实际扣款
        </p>
      )}

      <div className="acc-hero-status">
        <span className="acc-hero-icon" aria-hidden="true">
          <StatusIcon size={20} />
        </span>
        <div className="acc-hero-copy">
          <h2 id="store-cashier-heading">{orderStatus[order.status]}</h2>
          {expired ? (
            <p className="acc-hero-desc" role="status">
              支付已超时，系统将自动取消订单。
            </p>
          ) : (
            <p className="acc-hero-desc">
              {order.cancelReason ? `取消原因：${order.cancelReason}` : description}
            </p>
          )}
          {pending && (
            <p className="acc-deadline" role="timer">
              <span>剩余支付时间</span>
              <strong>{countdown(expired ? 0 : (deadline - now) / 1000)}</strong>
            </p>
          )}
          <p className="acc-hero-next">
            <span>下一步</span>
            {next}
          </p>
        </div>
      </div>

      <div className="acc-hero-sum">
        <span className="acc-label">{orderAmountLabel(order)}</span>
        <strong className="acc-hero-amount">{money(order.payableAmountCents)}</strong>
        <div className="acc-hero-actions">
          {pending && !expired && (
            <>
              <ConfirmButton
                title="取消这笔订单？"
                description="取消后将恢复商品库存与优惠券名额，订单不可再付款。"
                onConfirm={() => operate("cancel")}
                disabled={busy}
              >
                取消订单
              </ConfirmButton>
              <button
                type="button"
                className="lm-btn primary"
                onClick={() => operate("pay")}
                disabled={busy}
              >
                立即模拟付款
              </button>
            </>
          )}
          {order.status === "SHIPPED" && (
            <ConfirmReceipt
              onConfirm={() => operate("confirm-delivery")}
              disabled={busy}
              compact={false}
            />
          )}
          {order.status === "COMPLETED" &&
            (unreviewed > 0 ? (
              <a className="lm-btn primary" href="#store-order-items">
                去评价 {number(unreviewed)} 件商品
                <ArrowRight size={15} aria-hidden="true" />
              </a>
            ) : (
              <span className="acc-hero-done">
                <CircleCheck size={15} aria-hidden="true" /> 商品已全部评价
              </span>
            ))}
          {order.status === "CANCELLED" && (
            <Link className="lm-btn" to="/products">
              再逛商品
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function OrderDetails({ orderNo }: { orderNo: string }) {
  const path = `/orders/${encodeURIComponent(orderNo)}`;
  const detail = useOrderResource<OrderDetail>(path);
  const { refreshUser } = useStore();
  const action = useAction();
  const [serverExpired, setServerExpired] = useState(false);
  const [reviewItem, setReviewItem] = useState<OrderItem>();
  const [reviewNotice, setReviewNotice] = useState("");
  const [mailType, setMailType] = useState<MailType>();
  const order = detail.data;

  const recordedTypes = order?.emails.map(({ type }) => type) ?? [];
  const missingMail = Boolean(
    order &&
      ((order.paidAt && !recordedTypes.includes("PAYMENT_RECEIPT")) ||
        (order.shippedAt && !recordedTypes.includes("SHIPMENT_CONFIRM")) ||
        (order.completedAt && !recordedTypes.includes("DELIVERY_CONFIRM"))),
  );
  const awaitingMail = missingMail || order?.emails.some(({ status }) => status === "FAILED");
  const status = order?.status;
  const { refresh } = detail;

  useEffect(() => {
    if (!awaitingMail) return;
    let remaining = 6;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void refresh();
      if (--remaining === 0) window.clearInterval(timer);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [status, awaitingMail, refresh]);

  function operate(operation: Operation) {
    void action.run(async () => {
      let updated: OrderDetail;
      try {
        updated = await api<OrderDetail>(`${path}/${operation}`, { method: "POST" });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          if (error.code === "ORDER_EXPIRED") setServerExpired(true);
          void refresh(true);
        }
        throw error;
      }
      detail.update(() => updated);
      const refreshOrder = refresh();
      if (operation === "confirm-delivery") {
        try {
          await refreshUser();
        } catch (error) {
          throw new Error(`已确认收货，但未能更新会员信息：${message(error)}`);
        } finally {
          await refreshOrder;
        }
      } else {
        await refreshOrder;
      }
    }, successes[operation]);
  }

  return (
    <section className="lm-container narrow lm-page acc-detail">
      <Link className="lm-back-link" to="/orders">
        <ArrowLeft size={15} aria-hidden="true" /> 返回我的订单
      </Link>

      <header className="acc-detail-head">
        <div>
          <h1>订单详情</h1>
          <div className="acc-detail-meta">
            <CopyOrderNo orderNo={order?.orderNo ?? orderNo} />
            {order && (
              <time dateTime={order.createdAt}>下单时间 {date(order.createdAt)}</time>
            )}
          </div>
        </div>
        {order && (
          <button
            className="lm-btn compact acc-refresh"
            type="button"
            disabled={detail.loading}
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} aria-hidden="true" /> 刷新状态
          </button>
        )}
      </header>

      <ResourceState
        loading={detail.loading && !order}
        error={detail.error}
        retry={() => void refresh()}
      />

      {order && (
        <>
          <OrderProgress
            order={order}
            serverExpired={serverExpired}
            busy={action.busy}
            refresh={refresh}
            operate={operate}
          />
          {action.busy && (
            <p className="lm-loading" role="status">
              正在处理订单…
            </p>
          )}
          <Feedback error={action.error} notice={reviewNotice || action.notice} />

          {(order.status === "SHIPPED" || order.status === "COMPLETED") && (
            <section className="acc-sec acc-ship" aria-labelledby="store-tracking-heading">
              <h2 id="store-tracking-heading">物流与收货</h2>
              <dl className="acc-ship-row">
                <div>
                  <dt>物流公司</dt>
                  <dd>{order.shippingCarrier ?? "未填写"}</dd>
                </div>
                <div>
                  <dt>运单号</dt>
                  <dd className="acc-mono">{order.trackingNo ?? "未填写"}</dd>
                </div>
                {order.shippedAt && (
                  <div>
                    <dt>发货时间</dt>
                    <dd>{date(order.shippedAt)}</dd>
                  </div>
                )}
                {order.completedAt && (
                  <div>
                    <dt>确认收货</dt>
                    <dd>{date(order.completedAt)}</dd>
                  </div>
                )}
              </dl>
              <p className="acc-ship-note">
                {order.status === "SHIPPED"
                  ? "商品在途，收到后可在上方确认收货。"
                  : "本订单已确认收货，物流信息保留备查。"}
              </p>
            </section>
          )}

          <div className="acc-detail-grid">
            <section
              className="acc-sec"
              id="store-order-items"
              aria-labelledby="store-order-items-heading"
            >
              <h2 id="store-order-items-heading">商品明细</h2>
              <ul className="acc-items">
                {order.items.map((item) => (
                  <li className="acc-item" key={item.id}>
                    <span className="acc-item-media">
                      <ProductPhoto product={{ coverUrl: item.imageUrl }} />
                    </span>
                    <div className="acc-item-copy">
                      <strong className="acc-item-title">{item.title}</strong>
                      <p className="acc-item-sub">{item.specSummary}</p>
                      <p className="acc-item-calc">
                        {money(item.unitPriceCents)} × {number(item.quantity)}
                      </p>
                    </div>
                    <div className="acc-item-total">
                      <span className="acc-label">小计</span>
                      <strong className="acc-money is-item">{money(item.subtotalCents)}</strong>
                    </div>
                    {order.status === "COMPLETED" && (
                      <div className="acc-item-review">
                        {item.isReviewed ? (
                          <span className="acc-reviewed">
                            <CircleCheck size={14} aria-hidden="true" /> 已评价
                          </span>
                        ) : (
                          <button
                            className="lm-btn compact"
                            type="button"
                            onClick={() => {
                              setReviewNotice("");
                              setReviewItem(item);
                            }}
                          >
                            写评价
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section className="acc-sec" aria-labelledby="order-totals-heading">                <h2 id="order-totals-heading">金额明细</h2>
                <dl className="acc-cost">
                  <div className="acc-cost-row">
                    <dt>商品小计</dt>
                    <dd>{money(order.subtotalCents)}</dd>
                  </div>
                  <div className="acc-cost-row">
                    <dt>
                      优惠券 {order.couponCode && <small className="acc-cost-code">{order.couponCode}</small>}
                    </dt>
                    <dd className={order.couponDiscountCents > 0 ? "is-cut" : undefined}>
                      {order.couponDiscountCents > 0 && "−"}
                      {money(order.couponDiscountCents)}
                    </dd>
                  </div>
                  <div className="acc-cost-row">
                    <dt>会员折扣</dt>
                    <dd className={order.memberDiscountCents > 0 ? "is-cut" : undefined}>
                      {order.memberDiscountCents > 0 && "−"}
                      {money(order.memberDiscountCents)}
                    </dd>
                  </div>
                  <div className="acc-cost-row">
                    <dt>运费</dt>
                    <dd>{money(order.shippingFeeCents)}</dd>
                  </div>
                  <div className="acc-cost-row is-total">
                    <dt>{orderAmountLabel(order)}</dt>
                    <dd>{money(order.payableAmountCents)}</dd>
                  </div>
                </dl>
              </section>
            </div>

            <section className="acc-sec" aria-labelledby="store-order-address-heading">
              <h2 id="store-order-address-heading">收货信息</h2>
              <div className="acc-address-grid">
                <address className="acc-address">
                  <span className="acc-address-top">
                    <strong>{order.address.recipientName}</strong>
                    <span className="acc-mono">{order.address.phone}</span>
                  </span>
                  <p>
                    {[
                      order.address.province,
                      order.address.city,
                      order.address.district,
                      order.address.detail,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  </p>
                </address>
                <dl className="acc-meta is-inline">
                  <div>
                    <dt>买家备注</dt>
                    <dd>{order.buyerRemark ?? "未填写"}</dd>
                  </div>
                  {order.cancelReason && (
                    <div>
                      <dt>取消原因</dt>
                      <dd>{order.cancelReason}</dd>
                    </div>
                  )}
                  {order.paymentTxnNo && (
                    <div>
                      <dt>付款流水号</dt>
                      <dd className="acc-mono">{order.paymentTxnNo}</dd>
                    </div>
                  )}
                </dl>
              </div>
            </section>

          <section className="acc-sec" aria-labelledby="store-order-timeline-heading">
            <h2 id="store-order-timeline-heading">订单进度</h2>
            {order.events.length > 0 ? (
              <ol className="acc-timeline">
                {order.events.map((event, index) => (
                  <li key={`${event.createdAt}-${index}`}>
                    <div>
                      <strong>
                        {event.fromStatus ? `${orderStatus[event.fromStatus]} → ` : ""}
                        {orderStatus[event.toStatus]}
                      </strong>
                      <p>
                        {operatorLabels[event.operatorRole]}
                        {event.remark && ` · ${event.remark}`}
                      </p>
                    </div>
                    <time dateTime={event.createdAt}>{date(event.createdAt)}</time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="acc-note">暂无状态流转记录。</p>
            )}
          </section>

          <section className="acc-sec" aria-labelledby="store-order-emails-heading">
            <h2 id="store-order-emails-heading">关联邮件回执</h2>
            {order.emails.length > 0 && (
              <ul className="acc-mails">
                {order.emails.map((email) => (
                  <li className="acc-mail" key={`${email.type}-${email.createdAt}`}>
                    <div className="acc-mail-copy">
                      <strong>{mailTypes[email.type]}</strong>
                      <p>{email.subject}</p>
                    </div>
                    <span className="lm-status-pill" data-status={email.status}>
                      {mailStatuses[email.status]}
                    </span>
                    <time dateTime={email.sentAt ?? email.createdAt}>
                      {email.sentAt ? "发送于" : "生成于"} {date(email.sentAt ?? email.createdAt)}
                    </time>
                    <button
                      type="button"
                      className="lm-btn compact"
                      aria-label={`预览邮件：${email.subject}`}
                      onClick={() => setMailType(email.type)}
                    >
                      预览邮件
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {missingMail ? (
              <p className="acc-note">部分回执尚未生成，可稍后刷新查看。</p>
            ) : (
              order.emails.length === 0 && <p className="acc-note">这笔订单还没有邮件回执。</p>
            )}
          </section>
        </>
      )}

      {reviewItem && (
        <OrderReview
          orderPath={path}
          item={reviewItem}
          onClose={() => setReviewItem(undefined)}
          onConflict={() => void refresh(true)}
          onSaved={() => {
            detail.update((current) => ({
              ...current,
              items: current.items.map((item) =>
                item.id === reviewItem.id ? { ...item, isReviewed: 1 } : item,
              ),
            }));
            setReviewItem(undefined);
            setReviewNotice("评价已提交。");
            void refresh();
          }}
        />
      )}

      {mailType && (
        <EmailPreview orderPath={path} type={mailType} onClose={() => setMailType(undefined)} />
      )}
    </section>
  );
}

export function OrderDetailPage() {
  const { orderNo } = useParams<{ orderNo: string }>();
  return orderNo ? <OrderDetails key={orderNo} orderNo={orderNo} /> : null;
}
