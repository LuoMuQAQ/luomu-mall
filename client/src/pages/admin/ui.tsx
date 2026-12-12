import { useEffect, useRef } from "react";
import type { FormEvent, ReactNode } from "react";
import { ArrowDownToLine, ChevronLeft, ChevronRight, LoaderCircle, TriangleAlert, X } from "lucide-react";
import type { Page } from "../../lib/api";
import {
  memberTier,
  money as formatMoney,
  number as formatNumber,
  orderStatus,
} from "../../lib/format";

export const number = (value: number | string | null | undefined) =>
  value == null ? "—" : formatNumber(Number(value));

export const money = (value: number | string | null | undefined) =>
  value == null ? "—" : formatMoney(Number(value));

const shortDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "short",
  hour12: false,
});

export const date = (value: string | null | undefined) =>
  value ? shortDate.format(new Date(value)) : "—";

export const productStatuses = { ON_SALE: "已上架", DRAFT: "草稿", OFF_SHELF: "已下架" };
export const mailStatuses = { SENT: "已送达", MOCKED: "本地预览", FAILED: "投递失败" };
export const tiers = {
  BRONZE: `${memberTier.BRONZE}会员`,
  SILVER: `${memberTier.SILVER}会员`,
  GOLD: `${memberTier.GOLD}会员`,
};
export const browseActions = {
  LIST_VIEW: "浏览列表",
  SEARCH: "搜索商品",
  PRODUCT_DETAIL: "浏览详情",
};
export const purchaseActions = {
  CART_ADD: "加入购物车",
  ORDER_CREATED: "提交订单",
  ORDER_PAID: "订单付款",
  ORDER_SHIPPED: "订单发货",
  ORDER_COMPLETED: "确认收货",
  ORDER_CANCELLED: "取消订单",
  ORDER_EXPIRED: "超时关单",
};
export const activityLabels: Record<string, string> = { ...browseActions, ...purchaseActions };

const labels: Record<string, string> = {
  ...productStatuses,
  ...orderStatus,
  ...mailStatuses,
  ...tiers,
  ACTIVE: "正常",
  ENABLED: "已启用",
  SUSPENDED: "已停用",
  DISABLED: "已禁用",
  VISIBLE: "公开",
  HIDDEN: "已隐藏",
};

export function Badge({ value }: { value: string }) {
  const tone = ["ON_SALE", "COMPLETED", "ACTIVE", "ENABLED", "SENT", "VISIBLE"].includes(value)
    ? "good"
    : ["PENDING_PAYMENT", "PAID", "DRAFT", "GOLD"].includes(value)
      ? "wait"
      : value === "FAILED" || value === "DISABLED"
        ? "bad"
        : "quiet";
  return (
    <span className={`adm-badge tone-${tone}`}>
      <i aria-hidden="true" />
      {labels[value] ?? value}
    </span>
  );
}

export function PageHead({
  title,
  description,
  meta,
  action,
}: {
  title: string;
  description?: string;
  /** 用数据补充页面状态（数量、口径），替代重复解释页面用途的副标题。 */
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="adm-page-head">
      <div className="adm-page-head-main">
        <h1>{title}</h1>
        {meta && <p className="adm-page-meta">{meta}</p>}
        {description && <p>{description}</p>}
      </div>
      {action && <div className="adm-page-actions">{action}</div>}
    </header>
  );
}

export function ExportLink({ href }: { href: string }) {
  return (
    <a className="adm-btn" href={"/api" + href} download>
      <ArrowDownToLine size={15} strokeWidth={1.7} aria-hidden="true" /> 导出 CSV
    </a>
  );
}

export function Progress({
  loading,
  error,
  retry,
  children,
}: {
  loading?: boolean;
  error?: string;
  retry?: () => void;
  children: ReactNode;
}) {
  if (loading) {
    return (
      <div className="adm-surface adm-state" role="status" aria-live="polite">
        <LoaderCircle className="adc-spin" size={18} strokeWidth={1.7} aria-hidden="true" />
        <span>正在载入…</span>
      </div>
    );
  }
  if (error) {
    const readable = /failed to fetch|networkerror|load failed|network request failed/i.test(error)
      ? "网络连接失败，请检查网络后重试。"
      : error;
    return (
      <div className="adm-surface adm-state" role="alert">
        <TriangleAlert size={18} strokeWidth={1.7} aria-hidden="true" />
        <p>{readable}</p>
        {retry && (
          <button type="button" className="adm-btn" onClick={retry}>
            重试
          </button>
        )}
      </div>
    );
  }
  return children;
}

export function Feedback({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      {error && (
        <p className="adm-feedback error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="adm-feedback success" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

export type ColumnAlign = "left" | "right" | "center";

export function DataTable({
  headers,
  body,
  align,
  empty = "没有符合条件的记录。",
}: {
  headers: string[];
  body: ReactNode[][];
  /** Per-column alignment; numeric money / quantity / percent columns should be "right". */
  align?: readonly ColumnAlign[];
  empty?: ReactNode;
}) {
  const alignClass = (key: number) =>
    align?.[key] === "right" ? "adm-align-right" : align?.[key] === "center" ? "adm-align-center" : undefined;
  return (
    <div className="adm-table-wrap">
      <table>
        <thead>
          <tr>
            {headers.map((label, key) => (
              <th scope="col" key={key} className={alignClass(key)}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.length ? (
            body.map((row, index) => (
              <tr key={index}>
                {row.map((cell, key) => (
                  <td key={key} className={alignClass(key)} data-label={headers[key]}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={headers.length} className="adm-empty-cell">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Paging({
  result,
  setPage,
}: {
  result: Page<unknown>;
  setPage: (page: number) => void;
}) {
  return (
    <div className="adm-paging">
      <span>共 {number(result.total)} 条记录</span>
      <div className="adm-paging-ctrls">
        <button
          type="button"
          className="adm-icon-btn"
          aria-label="上一页"
          disabled={result.page <= 1}
          onClick={() => setPage(result.page - 1)}
        >
          <ChevronLeft size={16} strokeWidth={1.7} />
        </button>
        <span>
          第 {number(result.page)} 页 / 共 {number(Math.max(1, result.totalPages))} 页
        </span>
        <button
          type="button"
          className="adm-icon-btn"
          aria-label="下一页"
          disabled={result.page >= result.totalPages}
          onClick={() => setPage(result.page + 1)}
        >
          <ChevronRight size={16} strokeWidth={1.7} />
        </button>
      </div>
    </div>
  );
}

export function Drawer({
  title,
  subtitle,
  size,
  close,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  /** sm = 480px 简单表单 · lg = 840px 复杂商品编辑；不传保持原有 720px。 */
  size?: "sm" | "md" | "lg";
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={size ? `adm-drawer adm-drawer--${size}` : "adm-drawer"}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="adm-drawer-head">
        <div className="adm-drawer-heading">
          <h2>{title}</h2>
          {subtitle && <p className="adm-drawer-sub">{subtitle}</p>}
        </div>
        <button type="button" className="adm-icon-btn" aria-label="关闭抽屉" onClick={close}>
          <X size={19} strokeWidth={1.7} />
        </button>
      </header>
      <div className="adm-drawer-body">{children}</div>
    </dialog>
  );
}

export function FilterForm({
  children,
  apply,
  submitLabel = "筛选",
}: {
  children: ReactNode;
  apply: (values: Record<string, string>) => void;
  submitLabel?: string;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(
      Object.fromEntries(
        [...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()]),
      ),
    );
  }
  return (
    <form className="adm-filters" onSubmit={submit}>
      {children}
      <button className="adm-btn compact" type="submit">
        {submitLabel}
      </button>
    </form>
  );
}

export function Options({ values, all }: { values: Record<string, string>; all?: string }) {
  return (
    <>
      {all && <option value="">{all}</option>}
      {Object.entries(values).map(([value, label]) => (
        <option value={value} key={value}>
          {label}
        </option>
      ))}
    </>
  );
}

export function Thumbnail({ src }: { src?: string | null }) {
  return src ? (
    <img className="adm-thumb" src={src} width={38} height={38} alt="" loading="lazy" />
  ) : (
    <span className="adm-thumb" aria-hidden="true" />
  );
}
