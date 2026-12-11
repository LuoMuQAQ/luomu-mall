import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import {
  activityLabels,
  Badge,
  browseActions,
  DataTable,
  date,
  Drawer,
  ExportLink,
  Feedback,
  FilterForm,
  money,
  number,
  Options,
  PageHead,
  Paging,
  Progress,
  purchaseActions,
  tiers,
} from "./ui";

interface Customer {
  id: number;
  nickname: string;
  email: string;
  phone: string | null;
  memberTier: keyof typeof tiers;
  status: "ACTIVE" | "DISABLED";
  totalSpentCents: number;
  orderCount: number;
  createdAt: string;
  lastLoginAt: string | null;
}

interface LogEntry {
  id: number;
  kind?: "browse" | "purchase";
  action: string;
  userId: number | null;
  nickname: string | null;
  email: string | null;
  product: string | null;
  keyword?: string | null;
  orderNo?: string | null;
  amountCents?: number | null;
  createdAt: string;
}

type CustomerDetail = Customer & {
  favoriteCount: number;
  activity: LogEntry[];
  orders: { orderNo: string; status: string; payableCents: number; createdAt: string }[];
};

function CustomerDrawerBody({
  customer,
  expectedCustomerId,
  refreshing,
  onUpdated,
}: {
  customer: CustomerDetail;
  expectedCustomerId: number;
  refreshing: boolean;
  onUpdated: () => void;
}) {
  const action = useAction();
  const identityMismatch = customer.id !== expectedCustomerId;

  function toggleStatus() {
    if (identityMismatch) return;
    const targetId = expectedCustomerId;
    const status = customer.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    if (status === "DISABLED" && !window.confirm(`禁用「${customer.nickname}」并终止其全部会话？`)) {
      return;
    }
    void action.run(async () => {
      if (customer.id !== targetId) throw new Error("顾客记录已切换，请重新打开。");
      await api(`/admin/customers/${targetId}/status`, { method: "PATCH", json: { status } });
      onUpdated();
    }, status === "ACTIVE" ? "顾客账号已启用。" : "顾客账号已禁用。");
  }

  return (
    <div className="adm-drawer-stack">
      <dl className="adm-kv-grid">
        <div>
          <dt>顾客</dt>
          <dd>{customer.nickname}</dd>
        </div>
        <div>
          <dt>账号状态</dt>
          <dd>
            <Badge value={customer.status} />
          </dd>
        </div>
        <div>
          <dt>邮箱</dt>
          <dd>{customer.email}</dd>
        </div>
        <div>
          <dt>注册时间</dt>
          <dd>{date(customer.createdAt)}</dd>
        </div>
        <div>
          <dt>会员等级 / 累计实付</dt>
          <dd>
            {tiers[customer.memberTier]} · {money(customer.totalSpentCents)}
          </dd>
        </div>
        <div>
          <dt>收藏 / 订单</dt>
          <dd>
            {customer.favoriteCount} 件 / {customer.orderCount} 笔
          </dd>
        </div>
      </dl>

      <div>
        <button
          type="button"
          className={`adm-btn ${customer.status === "ACTIVE" ? "danger" : "primary"}`}
          disabled={action.busy || refreshing || identityMismatch}
          onClick={toggleStatus}
        >
          {customer.status === "ACTIVE" ? "禁用账号" : "启用账号"}
        </button>
      </div>

      <Feedback error={action.error} notice={action.notice} />

      <section>
        <h3>最近订单</h3>
        <DataTable
          headers={["订单编号", "状态", "实付金额", "时间"]}
          align={["left", "left", "right", "left"]}
          body={customer.orders.map((item) => [
            <Link to={`/admin/orders?order=${item.orderNo}`}>{item.orderNo}</Link>,
            <Badge value={item.status} />,
            money(item.payableCents),
            date(item.createdAt),
          ])}
        />
      </section>

      <section>
        <h3>最近行为轨迹</h3>
        {customer.activity.length > 0 ? (
          <ul className="adm-timeline">
            {customer.activity.map((record) => (
              <li key={`${record.kind}:${record.id}`}>
                <div>
                  <strong>{activityLabels[record.action] ?? record.action}</strong>
                  <small>
                    {[record.keyword, record.product, record.orderNo].filter(Boolean).join(" · ")}
                  </small>
                </div>
                <time>{date(record.createdAt)}</time>
              </li>
            ))}
          </ul>
        ) : (
          <div className="adm-empty-box">该顾客尚无行为记录。</div>
        )}
      </section>
    </div>
  );
}

export function CustomersPage() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [params, setParams] = useSearchParams();
  const selected = params.get("customer");
  const selectedId =
    selected && /^[1-9]\d*$/.test(selected) && Number.isSafeInteger(Number(selected))
      ? Number(selected)
      : undefined;
  const list = useResource<Page<Customer>>("/admin/customers" + query({ ...filters, page }), {
    keepPreviousData: true,
  });
  const detail = useResource<CustomerDetail>(
    selectedId !== undefined ? "/admin/customers/" + selectedId : null,
  );
  const action = useAction();

  function toggleStatus(customer: Customer) {
    const status = customer.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    if (status === "DISABLED" && !window.confirm(`禁用「${customer.nickname}」并终止其全部会话？`)) {
      return;
    }
    void action.run(async () => {
      await api(`/admin/customers/${customer.id}/status`, { method: "PATCH", json: { status } });
      list.reload();
      detail.reload();
    }, status === "ACTIVE" ? "顾客账号已启用。" : "顾客账号已禁用。");
  }

  return (
    <>
      <PageHead title="顾客管理" description="查看会员等级、消费累计、历史订单与行为轨迹。" />
      {!selected && <Feedback error={action.error} notice={action.notice} />}
      <div className="adm-surface">
        <FilterForm
          apply={(values) => {
            setPage(1);
            setFilters(values);
          }}
        >
          <input name="keyword" aria-label="搜索顾客" placeholder="搜索昵称、邮箱或手机号" />
          <select name="tier" aria-label="会员等级">
            <Options values={tiers} all="全部等级" />
          </select>
          <select name="status" aria-label="顾客状态">
            <Options values={{ ACTIVE: "正常", DISABLED: "已禁用" }} all="全部状态" />
          </select>
        </FilterForm>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={["顾客", "会员等级", "累计消费", "订单数", "状态", "最近登录", "操作"]}
                align={["left", "left", "right", "right", "left", "left", "left"]}
                body={list.data.items.map((item) => [
                  <button
                    type="button"
                    className="adm-item-cell"
                    onClick={() => setParams({ customer: String(item.id) })}
                  >
                    <span className="adm-avatar">{item.nickname.slice(0, 1)}</span>
                    <span>
                      <strong>{item.nickname}</strong>
                      <small>{item.email}</small>
                    </span>
                  </button>,
                  tiers[item.memberTier],
                  money(item.totalSpentCents),
                  number(item.orderCount),
                  <Badge value={item.status} />,
                  date(item.lastLoginAt),
                  <div className="adm-row-actions">
                    <button
                      type="button"
                      className="adm-text-btn"
                      onClick={() => setParams({ customer: String(item.id) })}
                    >
                      详情
                    </button>
                    <button
                      type="button"
                      className={`adm-text-btn${item.status === "ACTIVE" ? " danger" : ""}`}
                      disabled={action.busy}
                      onClick={() => toggleStatus(item)}
                    >
                      {item.status === "ACTIVE" ? "禁用" : "启用"}
                    </button>
                  </div>,
                ])}
              />
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </div>

      {selected && (
        <Drawer
          key={selected}
          title={selectedId !== undefined ? `顾客详情 #${selectedId}` : "顾客详情"}
          close={() => setParams({})}
        >
          <Progress
            loading={selectedId !== undefined && detail.loading}
            error={selectedId === undefined ? "顾客编号无效。" : detail.error}
            retry={selectedId !== undefined ? detail.reload : undefined}
          >
            {selectedId !== undefined && detail.data && detail.data.id === selectedId && (
              <CustomerDrawerBody
                key={detail.data.id}
                customer={detail.data}
                expectedCustomerId={selectedId}
                refreshing={detail.refreshing}
                onUpdated={() => {
                  list.reload();
                  detail.reload();
                }}
              />
            )}
          </Progress>
        </Drawer>
      )}
    </>
  );
}

function LogsBoard({ kind, onKind }: { kind: "browse" | "purchase"; onKind: (next: "browse" | "purchase") => void }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const list = useResource<Page<LogEntry>>("/admin/logs/" + kind + query({ ...filters, page }), {
    keepPreviousData: true,
  });
  const popular = useResource<{ keyword: string; count: number }[]>(
    kind === "browse"
      ? "/admin/logs/popular-searches" + query({ from: filters.from, to: filters.to })
      : null,
    { keepPreviousData: true },
  );
  const browse = kind === "browse";
  const base = "/admin/logs/" + kind;

  return (
    <>
      <PageHead
        title="行为日志"
        description="审计商品浏览、关键词检索与全链路购买事件。"
        action={<ExportLink href={base + "/export.csv" + query(filters)} />}
      />

      <div className="adm-tabs" aria-label="日志类型">
        {(
          [
            ["browse", "浏览与搜索日志"],
            ["purchase", "购买行为日志"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => onKind(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {browse && (
        <section className="adm-surface adm-hot-panel">
          <h2>热门搜索词</h2>
          <Progress {...popular} retry={popular.reload}>
            {popular.data?.length ? (
              <ul className="adm-hot-list">
                {popular.data.map((item) => (
                  <li key={item.keyword}>
                    <span>{item.keyword}</span>
                    <strong>{number(item.count)}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="adm-muted">所选时段内暂无搜索记录。</p>
            )}
          </Progress>
        </section>
      )}

      <div className="adm-surface">
        <FilterForm
          key={kind}
          apply={(values) => {
            setPage(1);
            setFilters(values);
          }}
        >
          <input
            aria-label="日志关键词"
            name="keyword"
            placeholder={browse ? "搜索顾客、商品或关键词" : "搜索顾客、商品或订单"}
          />
          <select aria-label="日志行为" name="action">
            <Options values={browse ? browseActions : purchaseActions} all="全部行为" />
          </select>
          <input aria-label="开始日期" type="date" name="from" />
          <input aria-label="结束日期" type="date" name="to" />
        </FilterForm>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={
                  browse
                    ? ["时间", "行为", "访问者", "商品", "搜索词"]
                    : ["时间", "行为", "顾客", "商品", "订单编号", "金额"]
                }
                align={browse ? undefined : ["left", "left", "left", "left", "left", "right"]}
                body={list.data.items.map((item) => [
                  date(item.createdAt),
                  activityLabels[item.action] ?? item.action,
                  item.userId ? (
                    <Link to={`/admin/customers?customer=${item.userId}`}>
                      {item.nickname ?? item.email}
                    </Link>
                  ) : (
                    "访客"
                  ),
                  item.product ?? "—",
                  ...(browse
                    ? [item.keyword ?? "—"]
                    : [
                        item.orderNo ? (
                          <Link to={`/admin/orders?order=${item.orderNo}`}>{item.orderNo}</Link>
                        ) : (
                          "—"
                        ),
                        money(item.amountCents),
                      ]),
                ])}
              />
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </div>
    </>
  );
}

export function LogsPage() {
  const [kind, setKind] = useState<"browse" | "purchase">("browse");
  return <LogsBoard key={kind} kind={kind} onKind={setKind} />;
}
