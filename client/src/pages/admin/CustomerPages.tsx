import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import { activityLabels, Badge, browseActions, DataTable, date, Drawer, ExportLink, Feedback,
  FilterForm, heading, money, number, Options, Paging, Progress, purchaseActions, tiers } from "./ui";

interface Customer { id: number; nickname: string; email: string; phone: string | null; memberTier: keyof typeof tiers; status: "ACTIVE" | "DISABLED";
  totalSpentCents: number; orderCount: number; createdAt: string; lastLoginAt: string | null }
interface LogEntry { id: number; kind?: "browse" | "purchase"; action: string; userId: number | null; nickname: string | null; email: string | null;
  product: string | null; keyword?: string | null; orderNo?: string | null; amountCents?: number | null; createdAt: string }
type CustomerDetail = Customer & { favoriteCount: number; activity: LogEntry[];
  orders: { orderNo: string; status: string; payableCents: number; createdAt: string }[] };

export function CustomersPage() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [params, setParams] = useSearchParams();
  const selected = params.get("customer");
  const list = useResource<Page<Customer>>("/admin/customers" + query({ ...filters, page }));
  const detail = useResource<CustomerDetail>(selected ? "/admin/customers/" + encodeURIComponent(selected) : null);
  const action = useAction();
  function change(customer: Customer) {
    const status = customer.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    if (status === "DISABLED" && !window.confirm(`禁用「${customer.nickname}」并使其当前会话失效？`)) return;
    void action.run(async () => {
      await api(`/admin/customers/${customer.id}/status`, { method: "PATCH", json: { status } });
      list.reload(); detail.reload();
    }, status === "ACTIVE" ? "顾客账号已启用。" : "顾客账号已禁用。");
  }
  return <>
    {heading("顾客管理", "查看会员状态、订单和浏览购买记录。")}
    {!selected && <Feedback error={action.error} notice={action.notice} />}
    <div className="surface"><FilterForm apply={(values) => { setPage(1); setFilters(values); }}>
      <input name="keyword" aria-label="搜索顾客" placeholder="搜索昵称、邮箱或手机号" />
      <select name="tier" aria-label="会员等级"><Options values={tiers} all="全部等级" /></select>
      <select name="status" aria-label="顾客状态"><Options values={{ ACTIVE: "正常", DISABLED: "已禁用" }} all="全部状态" /></select>
    </FilterForm>
    <Progress {...list} retry={list.reload}>{list.data && <>
      <DataTable headers={["顾客", "会员等级", "消费额", "订单数", "状态", "最近登录", "操作"]} body={list.data.items.map((item) => [
        <button className="item-with-image" onClick={() => setParams({ customer: String(item.id) })}><span className="avatar customer-avatar">{item.nickname.slice(0, 1)}</span>
          <span><strong>{item.nickname}</strong><small>{item.email}</small></span></button>,
        tiers[item.memberTier], money(item.totalSpentCents), number(item.orderCount), <Badge value={item.status} />, date(item.lastLoginAt),
        <div className="row-actions"><button className="text-button" onClick={() => setParams({ customer: String(item.id) })}>查看</button>
          <button className={`text-button ${item.status === "ACTIVE" ? "danger" : ""}`} disabled={action.busy} onClick={() => change(item)}>{item.status === "ACTIVE" ? "禁用" : "启用"}</button></div>,
      ])} />
      <Paging result={list.data} setPage={setPage} />
    </>}</Progress></div>
    {selected && <Drawer title="顾客详情" close={() => setParams({})}>
      <Progress {...detail} retry={detail.reload}>{detail.data && <div className="drawer-stack">
        <dl className="detail-grid"><div><dt>顾客</dt><dd>{detail.data.nickname}</dd></div><div><dt>账号状态</dt><dd><Badge value={detail.data.status} /></dd></div>
          <div><dt>邮箱</dt><dd>{detail.data.email}</dd></div><div><dt>加入时间</dt><dd>{date(detail.data.createdAt)}</dd></div>
          <div><dt>会员等级 / 消费额</dt><dd>{tiers[detail.data.memberTier]} · {money(detail.data.totalSpentCents)}</dd></div>
          <div><dt>收藏 / 订单</dt><dd>{detail.data.favoriteCount} 件 / {detail.data.orderCount} 笔</dd></div></dl>
        <div><button className={`button ${detail.data.status === "ACTIVE" ? "danger" : "primary"}`}
          disabled={action.busy} onClick={() => detail.data && change(detail.data)}>{detail.data.status === "ACTIVE" ? "禁用账号" : "启用账号"}</button></div>
        <Feedback error={action.error} notice={action.notice} />
        <section><h3>最近订单</h3><DataTable headers={["订单编号", "状态", "实付金额", "时间"]} body={detail.data.orders.map((item) => [
          <Link to={`/admin/orders?order=${item.orderNo}`}>{item.orderNo}</Link>, <Badge value={item.status} />, money(item.payableCents), date(item.createdAt),
        ])} /></section>
        <section><h3>最近行为</h3>{detail.data.activity.length ? <ul className="timeline">{detail.data.activity.map((record) =>
          <li key={record.kind + ":" + record.id}><div><strong>{activityLabels[record.action] ?? record.action}</strong>
            <small>{[record.keyword, record.product, record.orderNo].filter(Boolean).join(" · ")}</small></div><time>{date(record.createdAt)}</time></li>)}</ul> :
          <div className="empty">该顾客尚无行为记录。</div>}</section>
      </div>}</Progress>
    </Drawer>}
  </>;
}

export function LogsPage() {
  const [kind, setKind] = useState<"browse" | "purchase">("browse");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const list = useResource<Page<LogEntry>>("/admin/logs/" + kind + query({ ...filters, page }));
  const popular = useResource<{ keyword: string; count: number }[]>(kind === "browse" ? "/admin/logs/popular-searches" +
    query({ from: filters.from, to: filters.to }) : null);
  const browse = kind === "browse";
  const base = "/admin/logs/" + kind;
  return <>
    {heading("行为日志", "查询浏览、搜索与订单操作记录。", <ExportLink href={base + "/export.csv" + query(filters)} />)}
    <div className="tabs" aria-label="日志类型">
      {([["browse", "浏览日志"], ["purchase", "购买日志"]] as const).map(([value, label]) => <button key={value}
        type="button" aria-pressed={kind === value} onClick={() => { setKind(value); setPage(1); setFilters({}); }}>{label}</button>)}
    </div>
    {browse && <section className="surface popular-panel"><h2>热门搜索</h2>
      <Progress {...popular} retry={popular.reload}>{popular.data?.length ? <ul>{popular.data.map((item) =>
        <li key={item.keyword}><span>{item.keyword}</span><strong>{number(item.count)}</strong></li>)}</ul> : <p>所选日期内暂无搜索记录。</p>}</Progress>
    </section>}
    <div className="surface"><FilterForm key={kind} apply={(values) => { setPage(1); setFilters(values); }}>
      <input aria-label="日志关键词" name="keyword" placeholder={browse ? "搜索顾客、商品或关键词" : "搜索顾客、商品或订单"} />
      <select aria-label="日志行为" name="action"><Options values={browse ? browseActions : purchaseActions} all="全部行为" /></select>
      <input aria-label="日志开始日期" type="date" name="from" /><input aria-label="日志结束日期" type="date" name="to" />
    </FilterForm>
    <Progress {...list} retry={list.reload}>{list.data && <>
      <DataTable headers={browse ? ["时间", "行为", "访问者", "商品", "搜索词"] : ["时间", "行为", "顾客", "商品", "订单编号", "金额"]}
        body={list.data.items.map((item) => [
          date(item.createdAt), activityLabels[item.action] ?? item.action,
          item.userId ? <Link to={`/admin/customers?customer=${item.userId}`}>{item.nickname ?? item.email}</Link> : "访客",
          item.product ?? "—",
          ...(browse ? [item.keyword ?? "—"] : [item.orderNo ? <Link to={`/admin/orders?order=${item.orderNo}`}>{item.orderNo}</Link> : "—", money(item.amountCents)]),
        ])} />
      <Paging result={list.data} setPage={setPage} />
    </>}</Progress></div>
  </>;
}
