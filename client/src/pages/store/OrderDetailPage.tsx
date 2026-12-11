import {
  ArrowLeft,
  CircleCheck,
  CircleX,
  Clock,
  Package,
  RefreshCw,
  Truck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, message, useAction, useResource } from "../../lib/api";
import { countdown, date, money, number, orderStatus } from "../../lib/format";
import { ConfirmReceipt } from "./OrderControls";
import {
  orderAmountLabel,
  paymentDeadline,
  useExpiryRefresh,
  useOrderClock,
  useOrderResource,
} from "./OrderData";
import type { MailType, OrderDetail, OrderItem, OrderMail } from "./OrderData";
import { OrderReview } from "./OrderReview";
import { useStore } from "./StoreContext";
import { ConfirmButton, Feedback, Modal, ProductImage, ResourceState } from "./StoreUI";

const statusDetails = {
  PENDING_PAYMENT: { icon: Clock, description: "请在倒计时结束前完成模拟付款。" },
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
        <div className="lm-mail-preview">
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

  return (
    <>
      <div className="lm-order-banner" data-status={order.status}>
        <div className="lm-order-banner-icon" aria-hidden="true">
          <StatusIcon size={22} />
        </div>
        <div>
          <h2>{orderStatus[order.status]}</h2>
          {expired ? (
            <p role="status">支付已超时，系统将自动取消订单。</p>
          ) : (
            <p>{order.cancelReason ? `取消原因：${order.cancelReason}` : description}</p>
          )}
        </div>
        {pending && (
          <div className="lm-deadline-box" role="timer">
            <span>剩余支付时间</span>
            <strong>{countdown(expired ? 0 : (deadline - now) / 1000)}</strong>
          </div>
        )}
      </div>

      {pending && !expired && (
        <section
          className="lm-surface lm-order-sec lm-cashier-bar"
          aria-labelledby="store-cashier-heading"
        >
          <div>
            <h2 id="store-cashier-heading">模拟收银台（课程演示环境）</h2>
            <p className="lm-muted">不会产生实际扣款，支付后自动生成付款回执邮件。</p>
          </div>
          <div className="lm-cashier-right">
            <div className="lm-order-amount">
              <span className="lm-muted">待付金额</span>
              <strong className="lm-price">{money(order.payableAmountCents)}</strong>
            </div>
            <div className="lm-actions">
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
            </div>
          </div>
        </section>
      )}
    </>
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
    <section className="lm-container lm-page lm-order-detail">
      <Link className="lm-back-link" to="/orders">
        <ArrowLeft size={15} aria-hidden="true" /> 返回我的订单
      </Link>

      <header className="lm-page-head">
        <div>
          <h1>订单详情</h1>
          <p className="lm-order-meta">
            订单号 <strong>{order?.orderNo ?? orderNo}</strong>
            {order && <time dateTime={order.createdAt}> · 下单时间 {date(order.createdAt)}</time>}
          </p>
        </div>
        {order && (
          <button
            className="lm-btn compact"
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
            <section
              className="lm-surface lm-order-sec lm-cashier-bar"
              aria-labelledby="store-tracking-heading"
            >
              <div>
                <h2 id="store-tracking-heading">物流与收货</h2>
                <dl className="lm-tracking-row">
                  <div>
                    <dt>物流公司</dt>
                    <dd>{order.shippingCarrier ?? "未填写"}</dd>
                  </div>
                  <div>
                    <dt>运单号</dt>
                    <dd>{order.trackingNo ?? "未填写"}</dd>
                  </div>
                </dl>
              </div>
              {order.status === "SHIPPED" && (
                <ConfirmReceipt
                  onConfirm={() => operate("confirm-delivery")}
                  disabled={action.busy}
                />
              )}
            </section>
          )}

          <div className="lm-order-grid">
            <section
              className="lm-surface lm-order-sec"
              aria-labelledby="store-order-items-heading"
            >
              <h2 id="store-order-items-heading">商品明细</h2>
              <ul className="lm-order-items">
                {order.items.map((item) => (
                  <li key={item.id}>
                    <span className="lm-thumb-box">
                      <ProductImage src={item.imageUrl} />
                    </span>
                    <div className="lm-order-item-copy">
                      <strong>{item.title}</strong>
                      <p className="lm-muted">{item.specSummary}</p>
                      <p className="lm-muted">
                        {money(item.unitPriceCents)} × {number(item.quantity)}
                      </p>
                    </div>
                    <div className="lm-order-item-total">
                      <span className="lm-muted">小计</span>
                      <strong>{money(item.subtotalCents)}</strong>
                    </div>
                    {order.status === "COMPLETED" && (
                      <div className="lm-order-item-review">
                        {item.isReviewed ? (
                          <span className="lm-reviewed-tag">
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

            <div className="lm-order-side">
              <section
                className="lm-surface lm-order-sec"
                aria-labelledby="order-totals-heading"
              >
                <h2 id="order-totals-heading">金额明细</h2>
                <dl className="lm-cost-list">
                  <div>
                    <dt>商品小计</dt>
                    <dd>{money(order.subtotalCents)}</dd>
                  </div>
                  <div>
                    <dt>
                      优惠券 {order.couponCode && <small>{order.couponCode}</small>}
                    </dt>
                    <dd>
                      {order.couponDiscountCents > 0 && "−"}
                      {money(order.couponDiscountCents)}
                    </dd>
                  </div>
                  <div>
                    <dt>会员折扣</dt>
                    <dd>
                      {order.memberDiscountCents > 0 && "−"}
                      {money(order.memberDiscountCents)}
                    </dd>
                  </div>
                  <div>
                    <dt>运费</dt>
                    <dd>{money(order.shippingFeeCents)}</dd>
                  </div>
                  <div className="lm-cost-total">
                    <dt>{orderAmountLabel(order)}</dt>
                    <dd className="lm-price">{money(order.payableAmountCents)}</dd>
                  </div>
                </dl>
              </section>

              <section
                className="lm-surface lm-order-sec"
                aria-labelledby="store-order-address-heading"
              >
                <h2 id="store-order-address-heading">收货信息</h2>
                <address className="lm-address-block">
                  <strong>{order.address.recipientName}</strong>{" "}
                  <span className="lm-muted">{order.address.phone}</span>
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
                <dl className="lm-meta-dl">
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
                      <dd>{order.paymentTxnNo}</dd>
                    </div>
                  )}
                </dl>
              </section>
            </div>
          </div>

          <section
            className="lm-surface lm-order-sec"
            aria-labelledby="store-order-timeline-heading"
          >
            <h2 id="store-order-timeline-heading">订单进度</h2>
            {order.events.length > 0 ? (
              <ol className="lm-timeline">
                {order.events.map((event, index) => (
                  <li key={`${event.createdAt}-${index}`}>
                    <div>
                      <strong>
                        {event.fromStatus ? `${orderStatus[event.fromStatus]} → ` : ""}
                        {orderStatus[event.toStatus]}
                      </strong>
                      <p className="lm-muted">
                        {operatorLabels[event.operatorRole]}
                        {event.remark && ` · ${event.remark}`}
                      </p>
                    </div>
                    <time dateTime={event.createdAt}>{date(event.createdAt)}</time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="lm-muted">暂无状态流转记录。</p>
            )}
          </section>

          <section
            className="lm-surface lm-order-sec"
            aria-labelledby="store-order-emails-heading"
          >
            <h2 id="store-order-emails-heading">关联邮件回执</h2>
            {order.emails.length > 0 && (
              <ul className="lm-email-list">
                {order.emails.map((email) => (
                  <li key={`${email.type}-${email.createdAt}`}>
                    <div>
                      <strong>{mailTypes[email.type]}</strong>
                      <p className="lm-muted">{email.subject}</p>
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
              <p className="lm-muted">部分回执尚未生成，可稍后刷新查看。</p>
            ) : (
              order.emails.length === 0 && <p className="lm-muted">这笔订单还没有邮件回执。</p>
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
