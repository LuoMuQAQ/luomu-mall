import { ArrowRight, Clock, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, ApiError, message, query, useAction } from "../../lib/api";
import type { Page } from "../../lib/api";
import { countdown, date, money, number, orderStatus } from "../../lib/format";
import { CopyOrderNo, ConfirmReceipt } from "./OrderControls";
import {
  orderAmountLabel,
  orderItemSummary,
  paymentDeadline,
  useExpiryRefresh,
  useOrderClock,
  useOrderResource,
} from "./OrderData";
import type { OrderSummary } from "./OrderData";
import { useStore } from "./StoreContext";
import { Empty, Feedback, Pagination, ResourceState } from "./StoreUI";
import type { OrderStatus } from "./types";

const statuses = ["", "PENDING_PAYMENT", "PAID", "SHIPPED", "COMPLETED", "CANCELLED"] as const;
type StatusFilter = OrderStatus | "";

function filterUrl(status: StatusFilter, keyword: string, page = 1) {
  return query({ status, keyword, page: page === 1 ? undefined : page });
}

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const status = statuses.find((value) => value === params.get("status")) ?? "";
  const keyword = (params.get("keyword") ?? "").trim().slice(0, 160);
  const [draft, setDraft] = useState(keyword);
  useEffect(() => {
    setDraft(keyword);
  }, [keyword]);
  const page = Math.max(1, Math.min(1_000_000, Number.parseInt(params.get("page") ?? "", 10) || 1));
  const { refreshUser } = useStore();
  const action = useAction();
  const orders = useOrderResource<Page<OrderSummary>>(
    "/orders" + query({ status, keyword, page, pageSize: 10 }),
  );
  const data = orders.data;
  const deadline =
    data?.items.reduce((latest, order) => Math.max(latest, paymentDeadline(order)), 0) ?? 0;
  const now = useOrderClock(deadline);
  const expired =
    data?.items.some(
      (order) => order.status === "PENDING_PAYMENT" && paymentDeadline(order) <= now,
    ) ?? false;
  useExpiryRefresh(expired, orders.refresh);
  const lastPage = data ? Math.max(1, data.totalPages) : page;

  function receive(orderNo: string) {
    void action.run(async () => {
      try {
        await api(`/orders/${encodeURIComponent(orderNo)}/confirm-delivery`, { method: "POST" });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) void orders.refresh(true);
        throw error;
      }
      const refreshOrders = orders.refresh(true);
      try {
        await refreshUser();
      } catch (error) {
        throw new Error(`已确认收货，但未能更新会员信息：${message(error)}`);
      } finally {
        await refreshOrders;
      }
    }, "已确认收货，可在订单详情中评价商品。");
  }

  return (
    <section className="lm-container narrow lm-page acc-orders">
      <header className="acc-orders-head">
        <div className="acc-orders-title">
          <h1>我的订单</h1>
          <p className="acc-orders-count">
            {data ? `共 ${number(data.total)} 笔订单` : "\u00a0"}
          </p>
        </div>

        <nav className="lm-tabs acc-filter" aria-label="按订单状态筛选">
          {statuses.map((value) => (
            <Link
              key={value}
              to={"/orders" + filterUrl(value, keyword)}
              aria-current={status === value ? "page" : undefined}
            >
              {value ? orderStatus[value] : "全部"}
            </Link>
          ))}
        </nav>

        <form
          className="acc-search"
          role="search"
          aria-label="搜索订单"
          onSubmit={(event) => {
            event.preventDefault();
            const value = draft.trim();
            setDraft(value);
            setParams(filterUrl(status, value));
          }}
        >
          <span className="acc-search-field">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              name="keyword"
              aria-label="订单号或商品名"
              placeholder="订单号或商品名"
              maxLength={160}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </span>
          <button className="lm-btn compact acc-search-submit" type="submit">
            搜索
          </button>
          {keyword && (
            <Link
              className="acc-search-clear"
              to={"/orders" + filterUrl(status, "")}
              aria-label={`清除搜索关键词 ${keyword}`}
            >
              <X size={15} aria-hidden="true" />
            </Link>
          )}
        </form>
      </header>

      <Feedback error={action.error} notice={action.notice} />
      <ResourceState
        loading={orders.loading && !data}
        error={orders.error}
        retry={() => void orders.refresh()}
      />

      {data &&
        (page > lastPage ? (
          <Empty title="这一页已没有订单">
            <Link className="lm-btn" to={"/orders" + filterUrl(status, keyword, lastPage)}>
              返回第 {lastPage} 页
            </Link>
          </Empty>
        ) : data.items.length === 0 ? (
          <Empty title={keyword || status ? "没有符合条件的订单" : "还没有订单"}>
            {keyword || status ? (
              <Link className="lm-btn" to="/orders">
                查看全部订单
              </Link>
            ) : (
              <Link className="lm-btn primary" to="/products">
                去逛商品
              </Link>
            )}
          </Empty>
        ) : (
          <>
            <div className="acc-order-list">
              {data.items.map((order) => {
                const pending = order.status === "PENDING_PAYMENT";
                const seconds = pending ? (paymentDeadline(order) - now) / 1000 : 0;
                const canPay = pending && seconds > 0;
                return (
                  <article className="acc-order" key={order.orderNo} data-status={order.status}>
                    <div className="acc-order-meta">
                      <CopyOrderNo orderNo={order.orderNo} />
                      <time className="acc-order-time" dateTime={order.createdAt}>
                        {date(order.createdAt)}
                      </time>
                      <span className="lm-status-pill" data-status={order.status}>
                        {orderStatus[order.status]}
                      </span>
                    </div>

                    <div className="acc-order-main">
                      <div className="acc-order-prod">
                        <h2 className="acc-order-title">
                          <Link to={`/orders/${encodeURIComponent(order.orderNo)}`}>
                            {order.firstProductTitle ?? "未记录商品"}
                          </Link>
                        </h2>
                        <p className="acc-order-sub">{orderItemSummary(order.itemCount)}</p>
                        {pending && (
                          <p className="acc-order-clock">
                            {canPay ? (
                              <span className="acc-clock" role="timer">
                                <Clock size={13} aria-hidden="true" />
                                剩余支付时间 <strong>{countdown(seconds)}</strong>
                              </span>
                            ) : (
                              <span className="acc-clock is-expired" role="status">
                                支付已超时，等待系统自动取消
                              </span>
                            )}
                          </p>
                        )}
                      </div>

                      <div className="acc-order-sum">
                        <span className="acc-label">{orderAmountLabel(order)}</span>
                        <strong className="acc-money">{money(order.payableAmountCents)}</strong>
                      </div>

                      <div className="acc-order-actions">
                        {order.status === "SHIPPED" && (
                          <div className="acc-order-control">
                            <ConfirmReceipt
                              onConfirm={() => receive(order.orderNo)}
                              disabled={action.busy}
                            />
                          </div>
                        )}
                        <Link
                          className={
                            canPay
                              ? "lm-btn primary compact acc-order-link"
                              : "lm-btn compact acc-order-link"
                          }
                          to={`/orders/${encodeURIComponent(order.orderNo)}`}
                          aria-label={`${canPay ? "去付款" : "查看详情"}，订单 ${order.orderNo}`}
                        >
                          {canPay ? "去付款" : "查看详情"}
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <Pagination
              page={page}
              totalPages={data.totalPages}
              onChange={(nextPage) => setParams(filterUrl(status, keyword, nextPage))}
            />
          </>
        ))}
    </section>
  );
}
