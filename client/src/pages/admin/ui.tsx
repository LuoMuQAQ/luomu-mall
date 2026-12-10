import { useEffect, useRef } from "react";
import type { FormEvent, ReactNode } from "react";
import { ArrowDownToLine, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Page } from "./api";

export const number = (value: number | string | null | undefined) => value == null ? "—" : new Intl.NumberFormat("zh-CN").format(Number(value));
export const money = (value: number | string | null | undefined) => value == null ? "—" :
  new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", minimumFractionDigits: 2 }).format(Number(value) / 100);
export const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short", hour12: false,
}).format(new Date(value)) : "—";

export const productStatuses = { ON_SALE: "已上架", DRAFT: "草稿", OFF_SHELF: "已下架" };
export const orderStatuses = { PENDING_PAYMENT: "待付款", PAID: "待发货", SHIPPED: "已发货", COMPLETED: "已完成", CANCELLED: "已取消" };
export const mailStatuses = { SENT: "已送达", MOCKED: "已预览", FAILED: "投递失败" };
export const tiers = { BRONZE: "青铜会员", SILVER: "白银会员", GOLD: "黄金会员" };
export const browseActions = { LIST_VIEW: "浏览列表", SEARCH: "搜索商品", PRODUCT_DETAIL: "浏览详情" };
export const purchaseActions = { CART_ADD: "加入购物车", ORDER_CREATED: "提交订单", ORDER_PAID: "订单付款",
  ORDER_SHIPPED: "订单发货", ORDER_COMPLETED: "确认收货", ORDER_CANCELLED: "取消订单", ORDER_EXPIRED: "超时关单" };
export const activityLabels: Record<string, string> = { ...browseActions, ...purchaseActions };
const labels: Record<string, string> = { ...productStatuses, ...orderStatuses, ...mailStatuses, ...tiers,
  ACTIVE: "正常", DISABLED: "已禁用", VISIBLE: "公开", HIDDEN: "已隐藏" };

export function Badge({ value }: { value: string }) {
  const tone = ["ON_SALE", "COMPLETED", "ACTIVE", "SENT", "VISIBLE"].includes(value) ? "good" :
    ["PENDING_PAYMENT", "PAID", "DRAFT", "GOLD"].includes(value) ? "wait" : value === "FAILED" ? "bad" : "quiet";
  return <span className={`badge badge-${tone}`}><span aria-hidden="true" />{labels[value] ?? value}</span>;
}

export function heading(title: string, description: string, action?: ReactNode) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}

export function ExportLink({ href }: { href: string }) {
  return <a className="button" href={"/api" + href} download><ArrowDownToLine size={17} />导出 CSV</a>;
}

export function Progress({ loading, error, retry, children }: { loading?: boolean; error?: string; retry?: () => void; children: ReactNode }) {
  if (loading) return <div className="surface empty" role="status"><span className="loading-bar" />正在载入…</div>;
  if (error) return <div className="surface empty" role="alert"><p>{error}</p>{retry && <button className="button" onClick={retry}>重试</button>}</div>;
  return children;
}

export function Feedback({ error, notice }: { error?: string; notice?: string }) {
  return <>{error && <p className="feedback error" role="alert">{error}</p>}
    {notice && <p className="feedback success" role="status">{notice}</p>}</>;
}

export function DataTable({ headers, body, empty = "没有符合条件的记录。" }: { headers: string[]; body: ReactNode[][]; empty?: string }) {
  return <div className="table-scroll"><table><thead><tr>{headers.map((label, key) => <th scope="col" key={key}>{label}</th>)}</tr></thead>
    <tbody>{body.length ? body.map((row, index) => <tr key={index}>{row.map((cell, key) => <td key={key}>{cell}</td>)}</tr>) :
      <tr><td colSpan={headers.length} className="empty">{empty}</td></tr>}</tbody></table></div>;
}

export function Paging({ result, setPage }: { result: Page<unknown>; setPage: (page: number) => void }) {
  return <div className="paging"><span>共 {number(result.total)} 条记录</span><div>
    <button className="icon-button" aria-label="上一页" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}><ChevronLeft size={17} /></button>
    <span>{number(result.page)} / {number(Math.max(1, result.totalPages))}</span>
    <button className="icon-button" aria-label="下一页" disabled={result.page >= result.totalPages} onClick={() => setPage(result.page + 1)}><ChevronRight size={17} /></button>
  </div></div>;
}

export function Drawer({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="drawer" aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }}>
    <header><h2>{title}</h2><button className="icon-button" type="button" aria-label="关闭详情" onClick={close}><X size={22} /></button></header>
    <div className="drawer-body">{children}</div>
  </dialog>;
}

export function FilterForm({ children, apply }: { children: ReactNode; apply: (values: Record<string, string>) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()])));
  }
  return <form className="filters" onSubmit={submit}>{children}<button className="button" type="submit">筛选</button></form>;
}

export function Options({ values, all }: { values: Record<string, string>; all?: string }) {
  return <>{all && <option value="">{all}</option>}{Object.entries(values).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</>;
}

export function Thumbnail({ src }: { src?: string | null }) {
  return src ? <img className="thumb" src={src} width={38} height={38} alt="" loading="lazy" /> : <span className="thumb no-thumb" aria-hidden="true" />;
}
