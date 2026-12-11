import { useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import { orderStatus as orderStatuses } from "../../lib/format";
import {
  Badge,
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

type Order = {
  id: number;
  orderNo: string;
  status: keyof typeof orderStatuses;
  createdAt: string;
  paidAt: string | null;
  payableAmountCents: number;
  firstProductTitle: string | null;
  itemCount: number | string | null;
};

type OrderDetail = Order & {
  address: Record<string, string>;
  buyerRemark: string | null;
  shippingCarrier: string | null;
  trackingNo: string | null;
  cancelReason: string | null;
  subtotalCents: number;
  couponDiscountCents: number;
  memberDiscountCents: number;
  items: {
    id: number;
    title: string;
    imageUrl: string | null;
    quantity: number;
    specSummary: string;
    subtotalCents: number;
  }[];
  events: { toStatus: keyof typeof orderStatuses; createdAt: string; remark: string | null }[];
  emails: { type: string; subject: string; status: string; createdAt: string }[];
};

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
  const identityMismatch = order.orderNo !== expectedOrderNo;

  function ship(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identityMismatch) return;
    const targetOrderNo = expectedOrderNo;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    void action.run(async () => {
      if (order.orderNo !== targetOrderNo) throw new Error("当前订单已切换，请重新确认。");
      await api(`/admin/orders/${targetOrderNo}/ship`, { method: "POST", json: values });
      refresh();
    }, "发货信息已保存并生成发货通知。");
  }

  function cancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identityMismatch) return;
    const targetOrderNo = expectedOrderNo;
    const reason = String(new FormData(event.currentTarget).get("reason")).trim();
    if (!window.confirm(`取消订单 ${targetOrderNo} 并回滚商品库存和优惠券名额？`)) return;
    void action.run(async () => {
      if (order.orderNo !== targetOrderNo) throw new Error("当前订单已切换，请重新确认。");
      await api(`/admin/orders/${targetOrderNo}/cancel`, { method: "POST", json: { reason } });
      refresh();
    }, "订单已取消。");
  }

  return (
    <div className="adm-drawer-stack">
      <dl className="adm-kv-grid">
        <div>
          <dt>订单状态</dt>
          <dd>
            <Badge value={order.status} />
          </dd>
        </div>
        <div>
          <dt>下单时间</dt>
          <dd>{date(order.createdAt)}</dd>
        </div>
        <div>
          <dt>实付金额</dt>
          <dd>{money(order.payableAmountCents)}</dd>
        </div>
        <div>
          <dt>优惠券 / 会员折扣</dt>
          <dd>
            {money(order.couponDiscountCents)} / {money(order.memberDiscountCents)}
          </dd>
        </div>
        <div className="span-all">
          <dt>收货信息</dt>
          <dd>
            {order.address.recipientName} · {order.address.phone}
            <br />
            {[order.address.province, order.address.city, order.address.district, order.address.detail]
              .filter(Boolean)
              .join(" ")}
          </dd>
        </div>
        {order.trackingNo && (
          <div className="span-all">
            <dt>物流信息</dt>
            <dd>
              {order.shippingCarrier} · {order.trackingNo}
            </dd>
          </div>
        )}
        {order.buyerRemark && (
          <div className="span-all">
            <dt>顾客备注</dt>
            <dd>{order.buyerRemark}</dd>
          </div>
        )}
        {order.cancelReason && (
          <div className="span-all">
            <dt>取消原因</dt>
            <dd>{order.cancelReason}</dd>
          </div>
        )}
      </dl>

      {order.status === "PAID" && (
        <form className="adm-fieldset adm-stack-form" onSubmit={ship}>
          <h3>录入物流并发货</h3>
          <div className="adm-form-grid">
            <label className="adm-field">
              物流公司
              <input name="carrier" required maxLength={80} placeholder="如 顺丰速运" />
            </label>
            <label className="adm-field">
              运单号
              <input name="trackingNo" required maxLength={100} />
            </label>
          </div>
          <button className="adm-btn primary" disabled={action.busy || refreshing || identityMismatch}>
            确认发货
          </button>
        </form>
      )}

      {order.status === "PENDING_PAYMENT" && (
        <form className="adm-fieldset adm-stack-form" onSubmit={cancel}>
          <h3>取消未付款订单</h3>
          <label className="adm-field">
            取消原因
            <input name="reason" defaultValue="后台取消" required maxLength={255} />
          </label>
          <button className="adm-btn danger" disabled={action.busy || refreshing || identityMismatch}>
            取消订单
          </button>
        </form>
      )}

      <Feedback error={action.error} notice={action.notice} />

      <section>
        <h3>商品明细</h3>
        <DataTable
          headers={["商品", "数量", "小计"]}
          align={["left", "right", "right"]}
          body={order.items.map((item) => [
            <span className="adm-item-cell">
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

      <section>
        <h3>状态时间线</h3>
        <ul className="adm-timeline">
          {order.events.map((event, index) => (
            <li key={index}>
              <div>
                <strong>{orderStatuses[event.toStatus]}</strong>
                {event.remark && <small>{event.remark}</small>}
              </div>
              <time>{date(event.createdAt)}</time>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>关联邮件</h3>
        <DataTable
          headers={["邮件", "状态", "时间"]}
          empty="这笔订单尚未生成邮件。"
          body={order.emails.map((row) => [row.subject, <Badge value={row.status} />, date(row.createdAt)])}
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
  const action = useAction();

  function refresh() {
    detail.reload();
    list.reload();
  }

  return (
    <>
      <PageHead
        title="订单管理"
        description="按条件查询订单、录入物流发货、关闭超时单并导出 CSV。"
        action={<ExportLink href={"/admin/orders/export.csv" + query(filters)} />}
      />
      <Feedback error={action.error} notice={action.notice} />
      <div className="adm-surface">
        <div className="adm-split-bar">
          <FilterForm
            apply={(values) => {
              setPage(1);
              setFilters(values);
            }}
          >
            <input name="keyword" aria-label="搜索订单" placeholder="搜索订单号或商品" />
            <select name="status" aria-label="订单状态">
              <Options values={orderStatuses} all="全部状态" />
            </select>
            <input name="from" type="date" aria-label="下单开始日期" />
            <input name="to" type="date" aria-label="下单结束日期" />
          </FilterForm>
          <button
            type="button"
            className="adm-btn compact"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                setSweepResult("");
                const result = await api<{ expired: number; failed: number }>(
                  "/admin/orders/expire",
                  { method: "POST" },
                );
                if (result.failed) {
                  throw new Error(`已关闭 ${result.expired} 笔，另有 ${result.failed} 笔待重试。`);
                }
                list.reload();
                setSweepResult(
                  result.expired
                    ? `已关闭 ${result.expired} 笔超时未付订单。`
                    : "当前没有待处理的超时订单。",
                );
              })
            }
          >
            检查超时订单
          </button>
        </div>

        <Feedback notice={sweepResult} />

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={["订单编号", "商品", "实付金额", "订单状态", "下单时间", "操作"]}
                align={["left", "left", "right", "left", "left", "left"]}
                body={list.data.items.map((item) => [
                  <button
                    type="button"
                    className="adm-text-btn"
                    onClick={() => setParams({ order: item.orderNo })}
                  >
                    {item.orderNo}
                  </button>,
                  <span>
                    {item.firstProductTitle ?? "—"}
                    <small>{number(item.itemCount)} 件</small>
                  </span>,
                  <strong>{money(item.payableAmountCents)}</strong>,
                  <Badge value={item.status} />,
                  date(item.createdAt),
                  <button
                    type="button"
                    className="adm-text-btn"
                    onClick={() => setParams({ order: item.orderNo })}
                  >
                    {item.status === "PAID" ? "处理发货" : "查看详情"}
                  </button>,
                ])}
              />
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </div>

      {orderNo && (
        <Drawer key={orderNo} title={`订单 ${orderNo}`} close={() => setParams({})}>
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
    </>
  );
}

type Review = {
  id: number;
  title: string;
  orderNo: string;
  rating: number;
  content: string;
  images: string[];
  isAnonymous: number;
  isVisible: number;
  adminReply: string | null;
  createdAt: string;
};

export function ReviewsPage() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Review | null>(null);
  const list = useResource<Page<Review>>("/admin/reviews" + query({ page }), {
    keepPreviousData: true,
  });
  const action = useAction();

  function update(review: Review, changes: { isVisible?: boolean; reply?: string | null }) {
    void action.run(async () => {
      const updated = await api<Review>("/admin/reviews/" + review.id, {
        method: "PATCH",
        json: changes,
      });
      setSelected((current) => (current?.id === review.id ? { ...current, ...updated } : current));
      list.reload();
    }, "评价已更新。");
  }

  return (
    <>
      <PageHead title="评价管理" description="审核已购商品评价、发表商家回复或控制展示状态。" />
      <Feedback error={selected ? undefined : action.error} notice={selected ? undefined : action.notice} />
      <Progress {...list} retry={list.reload}>
        {list.data && (
          <div className="adm-surface">
            <DataTable
              headers={["商品 / 订单", "评分", "评价正文", "状态", "评价时间", "操作"]}
              align={["left", "right", "left", "left", "left", "left"]}
              body={list.data.items.map((item) => [
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.orderNo}</small>
                </span>,
                `${item.rating} / 5`,
                <span className="adm-truncate">{item.content}</span>,
                <Badge value={item.isVisible ? "VISIBLE" : "HIDDEN"} />,
                date(item.createdAt),
                <div className="adm-row-actions">
                  <button type="button" className="adm-text-btn" onClick={() => setSelected(item)}>
                    查看 / 回复
                  </button>
                  <button
                    type="button"
                    className="adm-text-btn"
                    disabled={action.busy}
                    onClick={() => update(item, { isVisible: !item.isVisible })}
                  >
                    {item.isVisible ? "隐藏" : "恢复"}
                  </button>
                </div>,
              ])}
            />
            <Paging result={list.data} setPage={setPage} />
          </div>
        )}
      </Progress>

      {selected && (
        <Drawer key={selected.id} title="评价详情" close={() => setSelected(null)}>
          <div className="adm-drawer-stack">
            <dl className="adm-kv-grid">
              <div>
                <dt>商品</dt>
                <dd>{selected.title}</dd>
              </div>
              <div>
                <dt>评分</dt>
                <dd>{selected.rating} / 5</dd>
              </div>
              <div>
                <dt>公开状态</dt>
                <dd>
                  <Badge value={selected.isVisible ? "VISIBLE" : "HIDDEN"} />
                </dd>
              </div>
              <div>
                <dt>匿名评价</dt>
                <dd>{selected.isAnonymous ? "是" : "否"}</dd>
              </div>
            </dl>
            <p className="adm-review-text">{selected.content}</p>
            {selected.images?.length > 0 && (
              <div className="adm-review-imgs">
                {selected.images.map((url) => (
                  <a href={url} key={url} target="_blank" rel="noreferrer">
                    <img src={url} alt="顾客晒图" />
                  </a>
                ))}
              </div>
            )}
            <form
              className="adm-stack-form"
              onSubmit={(event) => {
                event.preventDefault();
                const reply = String(new FormData(event.currentTarget).get("reply")).trim();
                update(selected, { reply: reply || null });
              }}
            >
              <label className="adm-field">
                商家回复
                <textarea
                  name="reply"
                  maxLength={2000}
                  rows={4}
                  defaultValue={selected.adminReply ?? ""}
                />
              </label>
              <div className="adm-row-actions">
                <button className="adm-btn primary" disabled={action.busy}>
                  保存回复
                </button>
                <button
                  type="button"
                  className="adm-btn"
                  disabled={action.busy}
                  onClick={() => update(selected, { isVisible: !selected.isVisible })}
                >
                  {selected.isVisible ? "隐藏评价" : "恢复公开"}
                </button>
              </div>
            </form>
            <Feedback error={action.error} notice={action.notice} />
          </div>
        </Drawer>
      )}
    </>
  );
}

type Mail = {
  id: number;
  orderNo: string;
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
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const list = useResource<Page<Mail>>("/admin/emails" + query({ status, page }), {
    keepPreviousData: true,
  });
  const detail = useResource<Mail & { html: string }>(
    selected === null ? null : "/admin/emails/" + selected,
  );
  const action = useAction();
  const [retryStatus, setRetryStatus] = useState("");

  function retry(id: number) {
    setRetryStatus("");
    void action.run(async () => {
      const result = await api<{ status: keyof typeof mailStatuses }>(`/admin/emails/${id}/retry`, {
        method: "POST",
      });
      setRetryStatus(mailStatuses[result.status]);
      list.reload();
      detail.reload();
    });
  }

  return (
    <>
      <PageHead title="邮件记录" description="检查付款、发货与收货通知正文及投递状态。" />
      <Feedback
        error={selected === null ? action.error : undefined}
        notice={selected === null && retryStatus ? "重发结果：" + retryStatus : undefined}
      />
      <div className="adm-surface">
        <FilterForm
          apply={(values) => {
            setPage(1);
            setStatus(values.status);
          }}
        >
          <select name="status" aria-label="邮件状态">
            <Options values={mailStatuses} all="所有投递状态" />
          </select>
        </FilterForm>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={["邮件标题", "收件人", "订单号", "状态", "记录时间", "操作"]}
                body={list.data.items.map((mail) => [
                  <strong>{mail.subject}</strong>,
                  mail.recipient,
                  mail.orderNo,
                  <Badge value={mail.status} />,
                  date(mail.createdAt),
                  <div className="adm-row-actions">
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
                        className="adm-text-btn"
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
      </div>

      {selected !== null && (
        <Drawer key={selected} title="邮件预览" close={() => setSelected(null)}>
          <Progress {...detail} retry={detail.reload}>
            {detail.data && detail.data.id === selected && (
              <div className="adm-drawer-stack">
                <dl className="adm-kv-grid">
                  <div>
                    <dt>主题</dt>
                    <dd>{detail.data.subject}</dd>
                  </div>
                  <div>
                    <dt>收件人</dt>
                    <dd>{detail.data.recipient}</dd>
                  </div>
                  <div>
                    <dt>投递状态</dt>
                    <dd>
                      <Badge value={detail.data.status} />
                    </dd>
                  </div>
                  <div>
                    <dt>重试次数</dt>
                    <dd>{detail.data.retryCount}</dd>
                  </div>
                </dl>
                {detail.data.errorMessage && <Feedback error={detail.data.errorMessage} />}
                <iframe
                  className="adm-mail-frame"
                  title="邮件正文"
                  srcDoc={detail.data.html}
                  sandbox=""
                />
                {detail.data.status === "FAILED" && (
                  <button
                    type="button"
                    className="adm-btn primary"
                    disabled={action.busy || detail.refreshing}
                    onClick={() => detail.data && retry(detail.data.id)}
                  >
                    重发邮件
                  </button>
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
    </>
  );
}
