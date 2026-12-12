import { useState } from "react";
import { ReceiptText, Search } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import { orderStatus } from "../../lib/format";
import {
  activityLabels,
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

/* ------------------------------------------------------------------ *
 * 状态标记与时间格式化：与订单、评价、邮件页保持同一套视觉语言。
 * ------------------------------------------------------------------ */

const recordLabels: Record<string, string> = {
  ...tiers,
  ...orderStatus,
  ACTIVE: "正常",
  DISABLED: "已禁用",
};

const TONE_GOOD = new Set(["ACTIVE", "COMPLETED"]);
const TONE_WAIT = new Set(["PAID", "PENDING_PAYMENT"]);
const TONE_BAD = new Set(["DISABLED"]);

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

const dayFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const clockFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const stampFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const stamp = (value: string | null | undefined) => (value ? stampFormat.format(new Date(value)) : "—");

function conditionsLine(parts: (string | false | undefined)[]) {
  const text = parts.filter(Boolean).join(" · ");
  return text || null;
}

/* ------------------------------------------------------------------ *
 * 顾客管理
 * ------------------------------------------------------------------ */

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
  visitorId?: string | null;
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
  const busy = action.busy || refreshing || identityMismatch;
  const active = customer.status === "ACTIVE";
  const groups = new Map<string, LogEntry[]>();
  for (const record of customer.activity) {
    const key = dayFormat.format(new Date(record.createdAt));
    const bucket = groups.get(key);
    if (bucket) bucket.push(record);
    else groups.set(key, [record]);
  }

  function toggleStatus() {
    if (identityMismatch) return;
    const targetId = expectedCustomerId;
    const status = active ? "DISABLED" : "ACTIVE";
    if (status === "DISABLED" && !window.confirm(`禁用「${customer.nickname}」并终止其全部会话？`)) {
      return;
    }
    void action.run(async () => {
      if (customer.id !== targetId) throw new Error("顾客记录已切换，请关闭抽屉后重新打开。");
      await api(`/admin/customers/${targetId}/status`, { method: "PATCH", json: { status } });
      onUpdated();
    }, status === "ACTIVE" ? "顾客账号已启用，可以重新登录商城。" : "顾客账号已禁用，已登录会话已终止。");
  }

  return (
    <div className="adr-drawer adr-drawer--customer">
      <div className="adr-customer-top">
        <span className="adr-avatar-lg" aria-hidden="true">
          {customer.nickname.trim().slice(0, 1) || "顾"}
        </span>
        <div className="adr-customer-id">
          <strong>{customer.nickname}</strong>
          <small>{customer.email}</small>
        </div>
      </div>

      <dl className="adr-facts">
        <div>
          <dt>会员等级</dt>
          <dd>
            <span className="adr-tier" data-tier={customer.memberTier}>
              {tiers[customer.memberTier]}
            </span>
          </dd>
        </div>
        <div>
          <dt>累计实付</dt>
          <dd className="adr-money">{money(customer.totalSpentCents)}</dd>
        </div>
        <div>
          <dt>订单数</dt>
          <dd>{number(customer.orderCount)} 笔</dd>
        </div>
        <div>
          <dt>收藏</dt>
          <dd>{number(customer.favoriteCount)} 件</dd>
        </div>
        <div>
          <dt>注册时间</dt>
          <dd>{date(customer.createdAt)}</dd>
        </div>
        <div>
          <dt>最近登录</dt>
          <dd>{date(customer.lastLoginAt)}</dd>
        </div>
      </dl>

      <section className="adr-section">
        <h3>账号状态</h3>
        <div className="adr-status-line">
          <RecordState value={customer.status} />
          <span className="adr-help">
            {active ? "账号正常，可以登录商城。" : "账号已禁用，无法登录商城。"}
          </span>
        </div>
        <p className="adr-help">
          {active
            ? `禁用「${customer.nickname}」后，该顾客无法登录商城，已登录的会话会立即失效；历史订单、评价与收藏都会保留。`
            : `启用「${customer.nickname}」后恢复登录；订单、会员等级与累计消费不受影响。`}
        </p>
        <button
          type="button"
          className={`adm-btn ${active ? "danger" : "primary"}`}
          disabled={busy}
          onClick={toggleStatus}
        >
          {active ? "禁用账号" : "启用账号"}
        </button>
        <Feedback error={action.error} notice={action.notice} />
      </section>

      <section className="adr-section">
        <h3>最近订单</h3>
        <DataTable
          headers={["订单编号", "状态", "订单金额", "时间"]}
          align={["left", "left", "right", "right"]}
          empty="该顾客还没有订单。"
          body={customer.orders.map((item) => [
            <Link className="adr-ref" key={item.orderNo} to={`/admin/orders?order=${item.orderNo}`}>
              {item.orderNo}
            </Link>,
            <RecordState key={`${item.orderNo}-state`} value={item.status} />,
            money(item.payableCents),
            date(item.createdAt),
          ])}
        />
      </section>

      <section className="adr-section">
        <h3>行为轨迹</h3>
        {groups.size > 0 ? (
          <div className="adr-trace">
            {[...groups].map(([day, records]) => (
              <div className="adr-trace-day" key={day}>
                <span className="adr-trace-date">{day}</span>
                <ul className="adr-trace-list">
                  {records.map((record) => (
                    <li key={`${record.kind ?? "log"}-${record.id}-${record.createdAt}`}>
                      <span className="adr-trace-time">{clockFormat.format(new Date(record.createdAt))}</span>
                      <span
                        className="adr-trace-dot"
                        data-kind={record.kind === "purchase" ? "purchase" : "browse"}
                        aria-hidden="true"
                      />
                      <div className="adr-trace-main">
                        <strong>{activityLabels[record.action] ?? record.action}</strong>
                        {[record.keyword, record.product, record.orderNo].filter(Boolean).length > 0 && (
                          <small>
                            {[record.keyword, record.product, record.orderNo].filter(Boolean).join(" · ")}
                          </small>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="adr-empty-line">该顾客尚无行为记录。</p>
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
  const filterKey = JSON.stringify(filters);
  const conditions = conditionsLine([
    filters.keyword && `关键词「${filters.keyword}」`,
    filters.tier && `等级「${tiers[filters.tier as keyof typeof tiers] ?? filters.tier}」`,
    filters.status && `账号「${filters.status === "ACTIVE" ? "正常" : "已禁用"}」`,
  ]);

  function applyFilters(values: Record<string, string>) {
    setPage(1);
    setFilters(values);
  }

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
    <div className="adr-page">
      <PageHead title="顾客管理" />
      {!selected && <Feedback error={action.error} notice={action.notice} />}

      <section className="adr-sheet adr-sheet--customers">
        <FilterForm key={filterKey} apply={applyFilters}>
          <label className="adr-filter-field adr-filter-keyword">
            <Search size={14} strokeWidth={1.8} aria-hidden="true" />
            <input
              type="search"
              name="keyword"
              placeholder="昵称、邮箱或手机号"
              aria-label="搜索昵称、邮箱或手机号"
              maxLength={160}
              defaultValue={filters.keyword ?? ""}
            />
          </label>
          <label className="adr-filter-field">
            <span>会员等级</span>
            <select name="tier" aria-label="会员等级" defaultValue={filters.tier ?? ""}>
              <Options values={tiers} all="全部等级" />
            </select>
          </label>
          <label className="adr-filter-field">
            <span>账号状态</span>
            <select name="status" aria-label="顾客状态" defaultValue={filters.status ?? ""}>
              <Options values={{ ACTIVE: "正常", DISABLED: "已禁用" }} all="全部状态" />
            </select>
          </label>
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
                headers={["顾客", "会员等级", "累计消费", "订单数", "账号状态", "最近登录", "操作"]}
                align={["left", "left", "right", "right", "left", "right", "right"]}
                empty="没有符合当前条件的顾客。"
                body={list.data.items.map((item) => [
                  <button
                    type="button"
                    className="adr-customer-cell"
                    key={item.id}
                    aria-label={`查看顾客 ${item.nickname}`}
                    onClick={() => setParams({ customer: String(item.id) })}
                  >
                    <span className="adm-avatar" aria-hidden="true">
                      {item.nickname.trim().slice(0, 1) || "顾"}
                    </span>
                    <span>
                      <strong>{item.nickname}</strong>
                      <small>{item.email}</small>
                    </span>
                  </button>,
                  <span className="adr-tier" data-tier={item.memberTier} key="tier">
                    {tiers[item.memberTier]}
                  </span>,
                  <strong className="adr-money" key="spent">
                    {money(item.totalSpentCents)}
                  </strong>,
                  <span key="orders">{number(item.orderCount)}</span>,
                  <RecordState key="status" value={item.status} />,
                  date(item.lastLoginAt),
                  <div className="adr-row-actions" key="actions">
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
                      aria-label={`${item.status === "ACTIVE" ? "禁用" : "启用"}顾客 ${item.nickname}`}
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
      </section>

      {selected && (
        <Drawer
          key={selected}
          size="md"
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
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 行为日志
 * ------------------------------------------------------------------ */

function logPerson(record: LogEntry) {
  if (record.userId) {
    return (
      <Link className="adr-log-person" to={`/admin/customers?customer=${record.userId}`}>
        <span>{record.nickname ?? record.email ?? `顾客 #${record.userId}`}</span>
        {record.nickname && record.email && <small>{record.email}</small>}
      </Link>
    );
  }
  return (
    <span className="adr-log-person">
      <span>访客</span>
      <small>{record.visitorId ? record.visitorId.slice(0, 8) : "未识别"}</small>
    </span>
  );
}

function LogsBoard({
  kind,
  onKind,
}: {
  kind: "browse" | "purchase";
  onKind: (next: "browse" | "purchase") => void;
}) {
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
  const filterKey = JSON.stringify(filters);
  const actionLabels = browse ? browseActions : purchaseActions;
  const conditions = conditionsLine([
    filters.keyword && `关键词「${filters.keyword}」`,
    filters.action && `行为「${activityLabels[filters.action] ?? filters.action}」`,
    (filters.from || filters.to) && `日期 ${filters.from || "不限"} 至 ${filters.to || "不限"}`,
  ]);

  function applyFilters(values: Record<string, string>) {
    setPage(1);
    setFilters(values);
  }

  return (
    <div className="adr-page">
      <PageHead
        title="行为日志"
        action={
          <span className="adr-primary-action">
            <ExportLink href={base + "/export.csv" + query(filters)} />
          </span>
        }
      />

      <nav className="adr-seg" aria-label="日志类型">
        <button type="button" aria-pressed={browse} onClick={() => onKind("browse")}>
          <Search size={14} strokeWidth={1.8} aria-hidden="true" />
          浏览与搜索
        </button>
        <button type="button" aria-pressed={!browse} onClick={() => onKind("purchase")}>
          <ReceiptText size={14} strokeWidth={1.8} aria-hidden="true" />
          购买
        </button>
      </nav>

      <section className="adr-sheet adr-sheet--logs">
        <FilterForm key={filterKey} apply={applyFilters}>
          <label className="adr-filter-field adr-filter-keyword">
            <Search size={14} strokeWidth={1.8} aria-hidden="true" />
            <input
              type="search"
              name="keyword"
              placeholder={browse ? "顾客、商品或关键词" : "顾客、商品或订单号"}
              aria-label="搜索日志"
              maxLength={160}
              defaultValue={filters.keyword ?? ""}
            />
          </label>
          <label className="adr-filter-field">
            <span>行为</span>
            <select name="action" aria-label="日志行为" defaultValue={filters.action ?? ""}>
              <Options values={actionLabels} all="全部行为" />
            </select>
          </label>
          <span className="adr-filter-field">
            <span>日期</span>
            <input type="date" name="from" aria-label="开始日期" defaultValue={filters.from ?? ""} />
            <span aria-hidden="true" className="adr-filter-dash">
              –
            </span>
            <input type="date" name="to" aria-label="结束日期" defaultValue={filters.to ?? ""} />
          </span>
        </FilterForm>

        {browse && (
          <div className="adr-hot" aria-label="热门搜索词">
            <span className="adr-hot-label">热门搜索词</span>
            {popular.loading ? (
              <span className="adr-hot-note">正在统计…</span>
            ) : popular.error ? (
              <button type="button" className="adm-text-btn" onClick={() => popular.reload()}>
                热门词暂时不可用，重试
              </button>
            ) : popular.data?.length ? (
              <ul className="adr-hot-list">
                {popular.data.map((item) => (
                  <li key={item.keyword}>
                    <button
                      type="button"
                      className="adr-hot-word"
                      aria-pressed={filters.keyword === item.keyword}
                      onClick={() => applyFilters({ ...filters, keyword: item.keyword })}
                    >
                      {item.keyword}
                      <b>{number(item.count)}</b>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="adr-hot-note">所选时段内暂无搜索记录。</span>
            )}
            {popular.data?.length ? <span className="adr-hot-note">按所选日期统计，点击词可筛选</span> : null}
          </div>
        )}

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
                headers={
                  browse
                    ? ["时间 · 编号", "行为", "访问者", "商品", "搜索词"]
                    : ["时间 · 编号", "行为", "顾客", "商品", "订单编号", "金额"]
                }
                align={browse ? undefined : ["left", "left", "left", "left", "left", "right"]}
                empty="没有符合当前条件的日志。"
                body={list.data.items.map((item) => [
                  <span className="adr-log-stamp" key="stamp">
                    <time dateTime={item.createdAt}>{stamp(item.createdAt)}</time>
                    <small>#{item.id}</small>
                  </span>,
                  activityLabels[item.action] ?? item.action,
                  logPerson(item),
                  <span className="adr-log-product" key="product">
                    {item.product ?? "—"}
                  </span>,
                  ...(browse
                    ? [
                        item.keyword ? (
                          <span className="adr-keyword" key="keyword">
                            {item.keyword}
                          </span>
                        ) : (
                          "—"
                        ),
                      ]
                    : [
                        item.orderNo ? (
                          <Link className="adr-ref" key="order" to={`/admin/orders?order=${item.orderNo}`}>
                            {item.orderNo}
                          </Link>
                        ) : (
                          "—"
                        ),
                        <strong className="adr-money" key="amount">
                          {money(item.amountCents)}
                        </strong>,
                      ]),
                ])}
              />
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </section>
    </div>
  );
}

export function LogsPage() {
  const [kind, setKind] = useState<"browse" | "purchase">("browse");
  return <LogsBoard key={kind} kind={kind} onKind={setKind} />;
}
