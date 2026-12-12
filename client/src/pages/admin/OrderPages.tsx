import { useState } from "react";
import type { FormEvent } from "react";
import { ChevronRight, Clock, Eye, EyeOff, Search } from "lucide-react";
import { useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import { orderStatus as orderStatuses } from "../../lib/format";
import {
  DataTable,
  date,
  Drawer,
  ExportLink,
  Feedback,
  FilterForm,
  mailStatuses,
  money,
  number,
  Options,
  PageHead,
  Paging,
  Progress,
  Thumbnail,
} from "./ui";

/* ------------------------------------------------------------------ *
 * 记录类页面共用的状态标记：短文本 + 低饱和圆点，不使用彩色胶囊。
 * ------------------------------------------------------------------ */

const recordLabels: Record<string, string> = {
  ...orderStatuses,
  ...mailStatuses,
  VISIBLE: "公开",
  HIDDEN: "已隐藏",
};

const TONE_GOOD = new Set(["COMPLETED", "SENT", "ACTIVE", "VISIBLE"]);
const TONE_WAIT = new Set(["PENDING_PAYMENT", "PAID", "MOCKED"]);
const TONE_BAD = new Set(["FAILED", "DISABLED"]);

function toneOf(value: string) {
  if (TONE_GOOD.has(value)) return "good";
  if (TONE_WAIT.has(value)) return "wait";
  if (TONE_BAD.has(value)) return "bad";
  return "quiet";
}

function RecordState({ value, label }: { value: string; label?: string }) {
  return (
    <span className={`adr-state tone-${toneOf(value)}`}>
      <i aria-hidden="true" />
      {label ?? recordLabels[value] ?? value}
    </span>
  );
}

function conditionsLine(parts: (string | false | undefined)[]) {
  const text = parts.filter(Boolean).join(" · ");
  return text || null;
}

/* ------------------------------------------------------------------ *
 * 订单管理
 * ------------------------------------------------------------------ */

type OrderStatusKey = keyof typeof orderStatuses;

type Order = {
  id: number;
  orderNo: string;
  status: OrderStatusKey;
  createdAt: string;
  paidAt: string | null;
  payableAmountCents: number;
  firstProductTitle: string | null;
  itemCount: number | string | null;
};

type OrderDetail = Order & {
  address: Record<string, string> | null;
  buyerRemark: string | null;
  shippingCarrier: string | null;
  trackingNo: string | null;
  cancelReason: string | null;
  subtotalCents: number;
  couponCode: string | null;
  couponDiscountCents: number;
  memberDiscountCents: number;
  expiresAt: string;
  items: {
    id: number;
    title: string;
    imageUrl: string | null;
    quantity: number;
    specSummary: string;
    subtotalCents: number;
  }[];
  events: {
    fromStatus: OrderStatusKey | null;
    toStatus: OrderStatusKey;
    remark: string | null;
    createdAt: string;
  }[];
  emails: { type: string; subject: string; status: string; createdAt: string }[];
};

type ShipErrors = { carrier?: string; trackingNo?: string };

const SHIP_CARRIER_MISSING = "请填写快递公司，例如「顺丰速运」。";
const SHIP_TRACKING_MISSING = "请填写运单号，可在快递面单上找到。";

function OrderDrawerBody({
  order,
  expectedOrderNo,
  refreshing,
  refresh,
}: {
  order: OrderDetail;
  expectedOrderNo: string;
  refreshing: boolean;
  refresh: () => void;
}) {
  const action = useAction();
  const [shipErrors, setShipErrors] = useState<ShipErrors>({});
  const [cancelError, setCancelError] = useState("");
  const identityMismatch = order.orderNo !== expectedOrderNo;
  const busy = action.busy || refreshing || identityMismatch;
  const address = order.address ?? {};
  const addressText = [address.province, address.city, address.district, address.detail]
    .filter(Boolean)
    .join(" ");
  const units = order.items.reduce((total, item) => total + item.quantity, 0);
  const discounts =
    order.couponDiscountCents > 0 || order.memberDiscountCents > 0
      ? [
          order.couponDiscountCents > 0 ? `优惠券 −${money(order.couponDiscountCents)}` : "",
          order.memberDiscountCents > 0 ? `会员折扣 −${money(order.memberDiscountCents)}` : "",
        ].filter(Boolean)
      : [];

  function ship(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const carrier = String(values.get("carrier") ?? "").trim();
    const trackingNo = String(values.get("trackingNo") ?? "").trim();
    const next: ShipErrors = {};
    if (!carrier) next.carrier = SHIP_CARRIER_MISSING;
    else if (carrier.length > 80) next.carrier = "快递公司名称最多 80 个字符。";
    if (!trackingNo) next.trackingNo = SHIP_TRACKING_MISSING;
    else if (!/^[A-Za-z0-9-]{4,64}$/.test(trackingNo)) {
      next.trackingNo = "运单号应为 4–64 位字母、数字或连字符，请核对面单。";
    }
    setShipErrors(next);
    if (next.carrier || next.trackingNo) return;
    const targetOrderNo = expectedOrderNo;
    void action.run(async () => {
      if (order.orderNo !== targetOrderNo) throw new Error("当前订单已切换，请关闭抽屉后重新打开。");
      if (order.status !== "PAID") throw new Error("订单状态已变化，请刷新后再确认发货。");
      await api(`/admin/orders/${encodeURIComponent(targetOrderNo)}/ship`, {
        method: "POST",
        json: { carrier, trackingNo },
      });
      refresh();
    }, "发货信息已保存，发货通知邮件已生成。");
  }

  function cancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (!reason) {
      setCancelError("请填写取消原因，便于在订单时间线中追溯。");
      return;
    }
    if (reason.length > 255) {
      setCancelError("取消原因最多 255 个字符。");
      return;
    }
    setCancelError("");
    const targetOrderNo = expectedOrderNo;
    if (!window.confirm(`取消订单 ${targetOrderNo} 并回滚商品库存和优惠券名额？`)) return;
    void action.run(async () => {
      if (order.orderNo !== targetOrderNo) throw new Error("当前订单已切换，请关闭抽屉后重新打开。");
      if (order.status !== "PENDING_PAYMENT") throw new Error("订单状态已变化，请刷新后再确认取消。");
      await api(`/admin/orders/${encodeURIComponent(targetOrderNo)}/cancel`, {
        method: "POST",
        json: { reason },
      });
      refresh();
    }, "订单已取消，库存与优惠券名额已回滚。");
  }

  return (
    <div className="adr-drawer adr-drawer--order">
      <div className="adr-order-hero">
        <div className="adr-order-hero-state">
          <span className="adr-kicker">订单状态</span>
          <RecordState value={order.status} />
          <dl className="adr-hero-times">
            <div>
              <dt>下单时间</dt>
              <dd>{date(order.createdAt)}</dd>
            </div>
            <div>
              <dt>支付时间</dt>
              <dd>{date(order.paidAt)}</dd>
            </div>
          </dl>
        </div>
        <div className="adr-order-hero-amount">
          <span className="adr-kicker">
            {order.status === "PAID" || order.status === "SHIPPED" || order.status === "COMPLETED"
              ? "实付金额"
              : "应付金额"}
          </span>
          <strong className="adr-money">{money(order.payableAmountCents)}</strong>
          <p className="adr-hero-sub">
            商品小计 {money(order.subtotalCents)}
            {discounts.map((item) => ` · ${item}`)}
          </p>
        </div>
      </div>

      <Feedback error={action.error} notice={action.notice} />

      {order.status === "PAID" && (
        <section className="adr-section adr-section--action">
          <h3>录入物流并发货</h3>
          <p className="adr-help">提交后订单转为「已发货」，并向顾客生成发货通知邮件。</p>
          <form className="adr-form" noValidate onSubmit={ship}>
            <div className="adr-form-grid">
              <label className="adr-field">
                快递公司
                <input
                  name="carrier"
                  maxLength={80}
                  placeholder="例如 顺丰速运"
                  aria-invalid={Boolean(shipErrors.carrier)}
                  aria-describedby={shipErrors.carrier ? "ship-carrier-error" : undefined}
                  onChange={() => shipErrors.carrier && setShipErrors((current) => ({ ...current, carrier: undefined }))}
                />
                {shipErrors.carrier && (
                  <small className="adr-field-error" id="ship-carrier-error" role="alert">
                    {shipErrors.carrier}
                  </small>
                )}
              </label>
              <label className="adr-field">
                运单号
                <input
                  name="trackingNo"
                  maxLength={100}
                  placeholder="面单上的运单号"
                  aria-invalid={Boolean(shipErrors.trackingNo)}
                  aria-describedby={shipErrors.trackingNo ? "ship-tracking-error" : undefined}
                  onChange={() =>
                    shipErrors.trackingNo && setShipErrors((current) => ({ ...current, trackingNo: undefined }))
                  }
                />
                {shipErrors.trackingNo && (
                  <small className="adr-field-error" id="ship-tracking-error" role="alert">
                    {shipErrors.trackingNo}
                  </small>
                )}
              </label>
            </div>
            <div className="adr-action-bar">
              <button className="adm-btn primary" disabled={busy}>
                确认发货
              </button>
              <span className="adr-help">运单号请与快递面单一致；发货后物流信息不能在此修改。</span>
            </div>
          </form>
        </section>
      )}

      {order.status === "PENDING_PAYMENT" && (
        <section className="adr-section adr-section--action adr-section--danger">
          <h3>关闭未付款订单</h3>
          <p className="adr-note">
            取消后：{units > 0 ? `${units} 件商品占用的库存将回滚入库；` : "本单没有商品，不涉及库存；"}
            {order.couponCode
              ? `优惠券 ${order.couponCode} 的已用名额会退回。`
              : "本单未使用优惠券，不涉及优惠名额。"}
          </p>
          <form className="adr-form" noValidate onSubmit={cancel}>
            <label className="adr-field">
              取消原因
              <input
                name="reason"
                defaultValue="后台取消"
                maxLength={255}
                aria-invalid={Boolean(cancelError)}
                aria-describedby={cancelError ? "cancel-reason-error" : undefined}
                onChange={() => cancelError && setCancelError("")}
              />
              {cancelError && (
                <small className="adr-field-error" id="cancel-reason-error" role="alert">
                  {cancelError}
                </small>
              )}
            </label>
            <div className="adr-action-bar">
              <button className="adm-btn danger" disabled={busy}>
                取消订单
              </button>
              <span className="adr-help">提交前会再次确认；已付款订单不能在这里直接取消。</span>
            </div>
          </form>
        </section>
      )}

      {(order.status === "SHIPPED" || order.status === "COMPLETED" || order.status === "CANCELLED") && (
        <section className="adr-section adr-section--action adr-section--idle">
          <h3>当前无需处理</h3>
          <p className="adr-help">
            {order.status === "SHIPPED"
              ? "货物已发出，等待顾客确认收货。物流信息见下方。"
              : order.status === "COMPLETED"
                ? "订单已完成，评价与邮件记录见下方。"
                : `订单已取消${order.cancelReason ? `：${order.cancelReason}` : ""}；库存与优惠名额已回滚，无需继续操作。`}
          </p>
        </section>
      )}

      <section className="adr-section">
        <h3>商品明细</h3>
        <DataTable
          headers={["商品", "数量", "小计"]}
          align={["left", "right", "right"]}
          empty="这笔订单没有商品记录。"
          body={order.items.map((item) => [
            <span className="adr-item-cell" key={item.id}>
              <Thumbnail src={item.imageUrl} />
              <span>
                <strong>{item.title}</strong>
                <small>{item.specSummary}</small>
              </span>
            </span>,
            number(item.quantity),
            money(item.subtotalCents),
          ])}
        />
      </section>

      <section className="adr-section">
        <h3>收货信息</h3>
        <dl className="adr-facts">
          <div>
            <dt>收件人</dt>
            <dd>{address.recipientName || "—"}</dd>
          </div>
          <div>
            <dt>联系电话</dt>
            <dd className="adr-mono">{address.phone || "—"}</dd>
          </div>
          <div className="adr-facts-wide">
            <dt>收货地址</dt>
            <dd>{addressText || "—"}</dd>
          </div>
        </dl>
      </section>

      <section className="adr-section">
        <h3>顾客备注</h3>
        {order.buyerRemark ? (
          <p className="adr-quote">{order.buyerRemark}</p>
        ) : (
          <p className="adr-empty-line">顾客未填写备注。</p>
        )}
      </section>

      <section className="adr-section">
        <h3>物流信息</h3>
        {order.shippingCarrier || order.trackingNo ? (
          <dl className="adr-facts">
            <div>
              <dt>快递公司</dt>
              <dd>{order.shippingCarrier || "—"}</dd>
            </div>
            <div>
              <dt>运单号</dt>
              <dd className="adr-mono">{order.trackingNo || "—"}</dd>
            </div>
          </dl>
        ) : (
          <p className="adr-empty-line">尚未发货，暂无物流信息。</p>
        )}
      </section>

      <section className="adr-section">
        <h3>状态时间线</h3>
        {order.events.length > 0 ? (
          <ol className="adr-timeline">
            {order.events.map((event, index) => (
              <li key={`${event.createdAt}-${event.toStatus}-${index}`}>
                <span className="adr-timeline-dot" aria-hidden="true" />
                <div className="adr-timeline-main">
                  <strong>
                    {event.fromStatus ? `${orderStatuses[event.fromStatus]} → ` : ""}
                    {orderStatuses[event.toStatus]}
                  </strong>
                  {event.remark && <small>{event.remark}</small>}
                </div>
                <time dateTime={event.createdAt}>{date(event.createdAt)}</time>
              </li>
            ))}
          </ol>
        ) : (
          <p className="adr-empty-line">这笔订单还没有状态记录。</p>
        )}
      </section>

      <section className="adr-section">
        <h3>关联邮件</h3>
        <DataTable
          headers={["邮件", "状态", "时间"]}
          empty="这笔订单尚未生成邮件。"
          body={order.emails.map((mail, index) => [
            mail.subject,
            <RecordState
              key={index}
              value={mail.status}
              label={mailStatusLabels[mail.status] ?? mailStatuses[mail.status as keyof typeof mailStatuses]}
            />,
            date(mail.createdAt),
          ])}
        />
      </section>
    </div>
  );
}

export function OrdersPage() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [sweepResult, setSweepResult] = useState("");
  const [params, setParams] = useSearchParams();
  // 校验、请求与身份比较统一使用同一规范值，避免小写链接拿到大写订单号后正文空白。
  const rawOrderNo = params.get("order")?.trim();
  const orderNo = rawOrderNo ? rawOrderNo.toUpperCase() : null;
  const validOrderNo = Boolean(orderNo && /^LM[A-Z0-9-]{1,38}$/.test(orderNo));
  const list = useResource<Page<Order>>("/admin/orders" + query({ ...filters, page }), {
    keepPreviousData: true,
  });
  const detail = useResource<OrderDetail>(
    validOrderNo && orderNo ? "/admin/orders/" + encodeURIComponent(orderNo) : null,
  );
  const toShip = useResource<Page<Order>>("/admin/orders" + query({ status: "PAID", pageSize: 1 }), {
    keepPreviousData: true,
  });
  const toPay = useResource<Page<Order>>("/admin/orders" + query({ status: "PENDING_PAYMENT", pageSize: 1 }), {
    keepPreviousData: true,
  });
  const action = useAction();
  const filterKey = JSON.stringify(filters);
  const conditions = conditionsLine([
    filters.keyword && `关键词「${filters.keyword}」`,
    filters.status && `状态「${orderStatuses[filters.status as OrderStatusKey] ?? filters.status}」`,
    (filters.from || filters.to) && `下单日期 ${filters.from || "不限"} 至 ${filters.to || "不限"}`,
  ]);
  const count = (resource: { data?: Page<Order> }) =>
    resource.data ? number(resource.data.total) : "—";

  function refresh() {
    void detail.reload();
    void list.reload();
    void toShip.reload();
    void toPay.reload();
  }

  function applyFilters(values: Record<string, string>) {
    setPage(1);
    setSweepResult("");
    setFilters(values);
  }

  function quickFilter(status: OrderStatusKey) {
    setPage(1);
    setSweepResult("");
    setFilters({ status });
  }

  return (
    <div className="adr-page">
      <PageHead
        title="订单管理"
        action={
          <>
            <button
              type="button"
              className="adm-btn"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  setSweepResult("");
                  const result = await api<{ expired: number; failed: number }>("/admin/orders/expire", {
                    method: "POST",
                  });
                  list.reload();
                  toShip.reload();
                  toPay.reload();
                  if (result.failed) {
                    throw new Error(
                      `已关闭 ${result.expired} 笔超时订单，另有 ${result.failed} 笔未能关闭，请稍后重试。`,
                    );
                  }
                  setSweepResult(
                    result.expired
                      ? `已关闭 ${result.expired} 笔超时未付订单。`
                      : "当前没有待处理的超时订单。",
                  );
                })
              }
            >
              <Clock size={15} strokeWidth={1.7} aria-hidden="true" />
              检查超时订单
            </button>
            <span className="adr-primary-action">
              <ExportLink href={"/admin/orders/export.csv" + query(filters)} />
            </span>
          </>
        }
      />

      <Feedback error={action.error} notice={sweepResult} />

      <section className="adr-sheet adr-sheet--orders" aria-labelledby="orders-todo-title">
        <div className="adr-todo">
          <div className="adr-todo-head">
            <h2 id="orders-todo-title">待处理</h2>
            <span>只看待发货或待付款订单</span>
          </div>
          <div className="adr-todo-grid">
            <button
              type="button"
              className="adr-todo-item"
              aria-pressed={filters.status === "PAID"}
              onClick={() => quickFilter("PAID")}
            >
              <span className="adr-todo-count">{count(toShip)}</span>
              <span className="adr-todo-copy">
                <strong>待发货</strong>
                <small>已付款，等待录入快递与运单号</small>
              </span>
              <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="adr-todo-item"
              aria-pressed={filters.status === "PENDING_PAYMENT"}
              onClick={() => quickFilter("PENDING_PAYMENT")}
            >
              <span className="adr-todo-count">{count(toPay)}</span>
              <span className="adr-todo-copy">
                <strong>待付款</strong>
                <small>等待顾客付款，超时后可关闭</small>
              </span>
              <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
        </div>

        <FilterForm key={filterKey} apply={applyFilters}>
          <label className="adr-filter-field adr-filter-keyword">
            <Search size={14} strokeWidth={1.8} aria-hidden="true" />
            <input
              type="search"
              name="keyword"
              placeholder="订单号或商品名"
              aria-label="搜索订单号或商品"
              maxLength={160}
              defaultValue={filters.keyword ?? ""}
            />
          </label>
          <label className="adr-filter-field">
            <span>状态</span>
            <select name="status" aria-label="订单状态" defaultValue={filters.status ?? ""}>
              <Options values={orderStatuses} all="全部状态" />
            </select>
          </label>
          <span className="adr-filter-field">
            <span>下单日期</span>
            <input type="date" name="from" aria-label="下单开始日期" defaultValue={filters.from ?? ""} />
            <span aria-hidden="true" className="adr-filter-dash">
              –
            </span>
            <input type="date" name="to" aria-label="下单结束日期" defaultValue={filters.to ?? ""} />
          </span>
        </FilterForm>

        {conditions && (
          <div className="adr-conditions">
            <span>当前条件：{conditions}</span>
            <button type="button" className="adm-text-btn" onClick={() => applyFilters({})}>
              清除条件
            </button>
          </div>
        )}

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={["订单编号", "商品", "订单金额", "订单状态", "下单时间", "操作"]}
                align={["left", "left", "right", "left", "right", "right"]}
                empty="没有符合当前条件的订单。"
                body={list.data.items.map((item) => [
                  <button
                    type="button"
                    className="adr-link"
                    key={item.orderNo}
                    aria-label={`查看订单 ${item.orderNo}`}
                    onClick={() => setParams({ order: item.orderNo })}
                  >
                    {item.orderNo}
                  </button>,
                  <span className="adr-cell-main" key="product">
                    <strong>{item.firstProductTitle ?? "未记录商品"}</strong>
                    <small>{item.itemCount == null ? "件数未记录" : `共 ${number(item.itemCount)} 件`}</small>
                  </span>,
                  <strong className="adr-money" key="amount">
                    {money(item.payableAmountCents)}
                  </strong>,
                  <RecordState key="status" value={item.status} />,
                  date(item.createdAt),
                  <button
                    type="button"
                    className="adm-text-btn"
                    key="action"
                    aria-label={`${item.status === "PAID" ? "录入物流" : "查看详情"}，订单 ${item.orderNo}`}
                    onClick={() => setParams({ order: item.orderNo })}
                  >
                    {item.status === "PAID" ? "录入物流" : "查看详情"}
                  </button>,
                ])}
              />
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </section>

      {orderNo && (
        <Drawer key={orderNo} size="lg" title={`订单 ${orderNo}`} close={() => setParams({})}>
          {!validOrderNo ? (
            <div className="adm-state" role="alert">
              <p>订单号无效，请检查链接中的订单编号。</p>
            </div>
          ) : (
            <Progress
              loading={detail.loading}
              error={
                detail.error ??
                (detail.data && detail.data.orderNo !== orderNo
                  ? "订单身份不一致，请关闭后重新打开这笔订单。"
                  : undefined)
              }
              retry={detail.reload}
            >
              {detail.data && detail.data.orderNo === orderNo && (
                <OrderDrawerBody
                  key={detail.data.orderNo}
                  order={detail.data}
                  expectedOrderNo={orderNo}
                  refreshing={detail.refreshing}
                  refresh={refresh}
                />
              )}
            </Progress>
          )}
        </Drawer>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 评价管理
 * ------------------------------------------------------------------ */

type Review = {
  id: number;
  title: string;
  orderNo: string;
  specSummary: string;
  rating: number;
  content: string;
  images: string[];
  isAnonymous: number;
  isVisible: number;
  adminReply: string | null;
  repliedAt: string | null;
  createdAt: string;
};

type ReviewActionGroup = "reply" | "visibility";

export function ReviewsPage() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Review | null>(null);
  const [lastAction, setLastAction] = useState<ReviewActionGroup | null>(null);
  const list = useResource<Page<Review>>("/admin/reviews" + query({ page }), {
    keepPreviousData: true,
  });
  const action = useAction();

  function update(review: Review, changes: { isVisible?: boolean; reply?: string | null }, group: ReviewActionGroup) {
    setLastAction(group);
    void action.run(async () => {
      const updated = await api<Review>("/admin/reviews/" + review.id, {
        method: "PATCH",
        json: changes,
      });
      setSelected((current) => (current?.id === review.id ? { ...current, ...updated } : current));
      list.reload();
    }, changes.reply !== undefined ? "商家回复已保存。" : changes.isVisible ? "评价已恢复公开。" : "评价已隐藏。");
  }

  return (
    <div className="adr-page">
      <PageHead title="评价管理" />
      <Feedback error={selected ? undefined : action.error} notice={selected ? undefined : action.notice} />
      <Progress {...list} retry={list.reload}>
        {list.data && (
          <section className="adr-sheet adr-sheet--reviews">
            <DataTable
              headers={["商品 / 订单", "评分", "顾客评价", "公开状态", "评价时间", "操作"]}
              align={["left", "right", "left", "left", "right", "right"]}
              empty="还没有顾客评价。"
              body={list.data.items.map((item) => [
                <span className="adr-cell-main" key="product">
                  <strong>{item.title}</strong>
                  <small className="adr-mono">{item.orderNo}</small>
                </span>,
                <span className="adr-rating-text" key="rating">
                  {item.rating} / 5
                </span>,
                <span className="adr-review-cell" key="content">
                  <span className="adr-truncate">{item.content}</span>
                  <small>
                    {item.isAnonymous ? "匿名标记" : "显示昵称"}
                    {item.adminReply ? ` · 商家已回复${item.repliedAt ? `（${date(item.repliedAt)}）` : ""}` : " · 未回复"}
                  </small>
                </span>,
                <RecordState key="visible" value={item.isVisible ? "VISIBLE" : "HIDDEN"} />,
                date(item.createdAt),
                <div className="adr-row-actions" key="actions">
                  <button
                    type="button"
                    className="adm-text-btn"
                    onClick={() => {
                      setLastAction(null);
                      setSelected(item);
                    }}
                  >
                    查看 / 回复
                  </button>
                  <button
                    type="button"
                    className="adm-text-btn"
                    disabled={action.busy}
                    onClick={() => update(item, { isVisible: !item.isVisible }, "visibility")}
                  >
                    {item.isVisible ? "隐藏" : "恢复"}
                  </button>
                </div>,
              ])}
            />
            <Paging result={list.data} setPage={setPage} />
          </section>
        )}
      </Progress>

      {selected && (
        <Drawer key={selected.id} size="md" title="评价详情" close={() => setSelected(null)}>
          <div className="adr-drawer adr-drawer--review">
            <dl className="adr-review-context">
              <div>
                <dt>商品</dt>
                <dd>{selected.title}</dd>
              </div>
              <div>
                <dt>订单</dt>
                <dd className="adr-mono">{selected.orderNo}</dd>
              </div>
              <div>
                <dt>评价时间</dt>
                <dd>{date(selected.createdAt)}</dd>
              </div>
              <div>
                <dt>规格</dt>
                <dd>{selected.specSummary || "—"}</dd>
              </div>
            </dl>

            <section className="adr-section adr-section--first">
              <h3>顾客评价</h3>
              <div className="adr-review-head">
                <span className="adr-rating" aria-label={`评分 ${selected.rating} 分，满分 5 分`}>
                  {[1, 2, 3, 4, 5].map((step) => (
                    <i key={step} className={step <= selected.rating ? "is-on" : undefined} aria-hidden="true" />
                  ))}
                  <b>{selected.rating} / 5</b>
                </span>
                <span className="adr-tag">{selected.isAnonymous ? "匿名标记" : "显示昵称"}</span>
              </div>
              <p className="adr-review-text">{selected.content}</p>
              {selected.images?.length > 0 && (
                <div className="adr-review-shots">
                  {selected.images.map((url, index) => (
                    <a href={url} key={url} target="_blank" rel="noreferrer">
                      <img src={url} alt={`顾客晒图 ${index + 1}`} loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
            </section>

            <section className="adr-section">
              <h3>商家回复</h3>
              <p className="adr-help">回复会以商家身份展示在公开评价下方；留空保存可清除已有回复。</p>
              {selected.adminReply && (
                <div className="adr-quote">
                  <small>当前回复{selected.repliedAt ? ` · ${date(selected.repliedAt)}` : ""}</small>
                  <p>{selected.adminReply}</p>
                </div>
              )}
              <form
                className="adr-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const reply = String(new FormData(event.currentTarget).get("reply") ?? "").trim();
                  update(selected, { reply: reply || null }, "reply");
                }}
              >
                <label className="adr-field">
                  回复内容
                  <textarea
                    name="reply"
                    maxLength={2000}
                    rows={4}
                    defaultValue={selected.adminReply ?? ""}
                    placeholder="写下对这位顾客的回应，例如感谢反馈或说明处理方式。"
                  />
                </label>
                <div className="adr-action-bar">
                  <button className="adm-btn primary" disabled={action.busy}>
                    保存回复
                  </button>
                  <span className="adr-help">保存回复不会改变评价的公开状态。</span>
                </div>
              </form>
              {lastAction === "reply" && <Feedback error={action.error} notice={action.notice} />}
            </section>

            <section className="adr-section">
              <h3>公开状态</h3>
              <div className="adr-status-line">
                <RecordState value={selected.isVisible ? "VISIBLE" : "HIDDEN"} />
                <span className="adr-help">
                  {selected.isVisible
                    ? "当前在商品页公开展示，顾客可以读到这条评价与商家回复。"
                    : "当前已隐藏，商品页不再展示这条评价，商品评分会重新计算。"}
                </span>
              </div>
              <p className="adr-help">
                隐藏或恢复只影响展示与评分，不删除评价正文和已有回复；与上方的回复保存互不影响。
              </p>
              <button
                type="button"
                className="adm-btn"
                disabled={action.busy}
                onClick={() => update(selected, { isVisible: !selected.isVisible }, "visibility")}
              >
                {selected.isVisible ? (
                  <>
                    <EyeOff size={15} strokeWidth={1.7} aria-hidden="true" /> 隐藏评价
                  </>
                ) : (
                  <>
                    <Eye size={15} strokeWidth={1.7} aria-hidden="true" /> 恢复公开
                  </>
                )}
              </button>
              {lastAction === "visibility" && <Feedback error={action.error} notice={action.notice} />}
            </section>
          </div>
        </Drawer>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 邮件记录
 * ------------------------------------------------------------------ */

const mailStatusLabels: Record<string, string> = {
  SENT: "已发送",
  MOCKED: "模拟（MOCK）",
  FAILED: "投递失败",
};

const mailTypes: Record<string, string> = {
  PAYMENT_RECEIPT: "付款回执",
  SHIPMENT_CONFIRM: "发货通知",
  DELIVERY_CONFIRM: "收货通知",
};

const mailFilters = [
  ["", "全部"],
  ["SENT", "已发送"],
  ["MOCKED", "模拟（MOCK）"],
  ["FAILED", "投递失败"],
] as const;

type MailFilterValue = (typeof mailFilters)[number][0];

type Mail = {
  id: number;
  orderNo: string;
  type: string;
  recipient: string;
  subject: string;
  status: keyof typeof mailStatuses;
  deliveryMode: string;
  errorMessage: string | null;
  retryCount: number;
  sentAt: string | null;
  createdAt: string;
};

export function EmailsPage() {
  const [status, setStatus] = useState<MailFilterValue>("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const list = useResource<Page<Mail>>("/admin/emails" + query({ status, page }), {
    keepPreviousData: true,
  });
  const detail = useResource<Mail & { html: string }>(
    selected === null ? null : "/admin/emails/" + selected,
  );
  const sent = useResource<Page<Mail>>("/admin/emails" + query({ status: "SENT", pageSize: 1 }), {
    keepPreviousData: true,
  });
  const mocked = useResource<Page<Mail>>("/admin/emails" + query({ status: "MOCKED", pageSize: 1 }), {
    keepPreviousData: true,
  });
  const failed = useResource<Page<Mail>>("/admin/emails" + query({ status: "FAILED", pageSize: 1 }), {
    keepPreviousData: true,
  });
  const action = useAction();
  const [retryStatus, setRetryStatus] = useState("");

  function reloadAll() {
    void list.reload();
    void detail.reload();
    void sent.reload();
    void mocked.reload();
    void failed.reload();
  }

  function retry(id: number) {
    setRetryStatus("");
    void action.run(async () => {
      const result = await api<{ status: keyof typeof mailStatuses }>(`/admin/emails/${id}/retry`, {
        method: "POST",
      });
      setRetryStatus(mailStatuses[result.status]);
      reloadAll();
    });
  }

  const totals = [sent.data?.total, mocked.data?.total, failed.data?.total];
  const countLabel = (value: MailFilterValue) => {
    if (value === "") {
      return totals.every((item) => item !== undefined)
        ? number(totals.reduce((sum, item) => sum + (item ?? 0), 0))
        : "—";
    }
    const resource = value === "SENT" ? sent : value === "MOCKED" ? mocked : failed;
    return resource.data ? number(resource.data.total) : "—";
  };

  return (
    <div className="adr-page">
      <PageHead title="邮件记录" />
      <Feedback
        error={selected === null ? action.error : undefined}
        notice={selected === null && retryStatus ? "重发结果：" + retryStatus : undefined}
      />

      <section className="adr-sheet adr-sheet--emails" aria-label="邮件记录">
        <div className="adr-status-filter">
          <span className="adr-kicker">投递状态</span>
          <nav aria-label="按投递状态筛选">
            {mailFilters.map(([value, label]) => (
              <button
                key={value || "ALL"}
                type="button"
                aria-pressed={status === value}
                data-tone={value === "FAILED" && !["0", "—"].includes(countLabel(value)) ? "bad" : undefined}
                onClick={() => {
                  setStatus(value);
                  setPage(1);
                }}
              >
                {label}
                <b>{countLabel(value)}</b>
              </button>
            ))}
          </nav>
        </div>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={["邮件主题", "收件人", "订单号", "状态", "记录时间", "操作"]}
                align={["left", "left", "left", "left", "right", "right"]}
                empty="还没有邮件记录。"
                body={list.data.items.map((mail) => [
                  <span className="adr-cell-main" key="subject">
                    <strong>{mail.subject}</strong>
                    <small>{mailTypes[mail.type] ?? mail.type}</small>
                  </span>,
                  <span className="adr-wrap" key="recipient">
                    {mail.recipient}
                  </span>,
                  <span className="adr-mono" key="order">
                    {mail.orderNo}
                  </span>,
                  <span className="adr-state-cell" key="status">
                    <RecordState
                      value={mail.status}
                      label={mailStatusLabels[mail.status] ?? mailStatuses[mail.status]}
                    />
                    <small>
                      {mail.status === "MOCKED"
                        ? "未真实发送"
                        : mail.status === "FAILED"
                          ? "可重发"
                          : mail.deliveryMode === "SMTP"
                            ? "SMTP"
                            : ""}
                    </small>
                  </span>,
                  date(mail.createdAt),
                  <div className="adr-row-actions" key="actions">
                    <button
                      type="button"
                      className="adm-text-btn"
                      onClick={() => {
                        setRetryStatus("");
                        setSelected(mail.id);
                      }}
                    >
                      预览
                    </button>
                    {mail.status === "FAILED" && (
                      <button
                        type="button"
                        className="adm-text-btn danger"
                        disabled={action.busy}
                        onClick={() => retry(mail.id)}
                      >
                        重发
                      </button>
                    )}
                  </div>,
                ])}
              />
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </section>

      {selected !== null && (
        <Drawer key={selected} size="md" title={`邮件预览 #${selected}`} close={() => setSelected(null)}>
          <Progress {...detail} retry={detail.reload}>
            {detail.data && detail.data.id === selected && (
              <div className="adr-drawer adr-drawer--mail">
                <div className="adr-mail-summary">
                  <span className="adr-kicker">{mailTypes[detail.data.type] ?? "邮件"}</span>
                  <strong className="adr-mail-subject">{detail.data.subject}</strong>
                </div>
                <dl className="adr-facts">
                  <div>
                    <dt>收件人</dt>
                    <dd className="adr-wrap">{detail.data.recipient}</dd>
                  </div>
                  <div>
                    <dt>订单号</dt>
                    <dd className="adr-mono">{detail.data.orderNo}</dd>
                  </div>
                  <div>
                    <dt>投递状态</dt>
                    <dd>
                      <RecordState
                        value={detail.data.status}
                        label={mailStatusLabels[detail.data.status]}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt>发送方式</dt>
                    <dd>{detail.data.deliveryMode === "MOCK" ? "模拟通道（未出网）" : detail.data.deliveryMode}</dd>
                  </div>
                  <div>
                    <dt>记录时间</dt>
                    <dd>{date(detail.data.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>投递时间</dt>
                    <dd>{detail.data.sentAt ? date(detail.data.sentAt) : "未真实发送"}</dd>
                  </div>
                  <div>
                    <dt>重试次数</dt>
                    <dd>{number(detail.data.retryCount)}</dd>
                  </div>
                </dl>

                {detail.data.errorMessage && (
                  <p className="adr-note adr-note--danger">投递失败原因：{detail.data.errorMessage}</p>
                )}

                <section className="adr-section adr-section--first">
                  <h3>邮件正文</h3>
                  <p className="adr-help">
                    以下正文在隔离的沙箱 iframe 中渲染，只用于核对内容，不会在后台页面执行脚本。
                  </p>
                  <div className="adr-mailbox">
                    <iframe className="adm-mail-frame" title="邮件正文" srcDoc={detail.data.html} sandbox="" />
                  </div>
                </section>

                {detail.data.status === "FAILED" && (
                  <div className="adr-action-bar">
                    <button
                      type="button"
                      className="adm-btn primary"
                      disabled={action.busy || detail.refreshing}
                      onClick={() => detail.data && retry(detail.data.id)}
                    >
                      重发邮件
                    </button>
                    <span className="adr-help">重发沿用原有收件人与正文，不会新建邮件。</span>
                  </div>
                )}
                <Feedback
                  error={action.error}
                  notice={retryStatus ? "重发结果：" + retryStatus : undefined}
                />
              </div>
            )}
          </Progress>
        </Drawer>
      )}
    </div>
  );
}
