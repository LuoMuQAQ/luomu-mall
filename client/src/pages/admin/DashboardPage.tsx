import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChartNoAxesCombined,
  CircleCheck,
  TriangleAlert,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link } from "react-router";
import { ProductPhoto } from "../../components/ProductPhoto";
import { query, useResource } from "../../lib/api";
import {
  formatRatePer100Views,
  noViewDataHint,
  rateMetricLabel,
  rateMetricShortLabel,
  ratePer100ViewsExplain,
  ratePer100ViewsParts,
} from "../../lib/reportMetric";
import {
  DataTable,
  ExportLink,
  FilterForm,
  money,
  number,
  PageHead,
  Progress,
} from "./ui";

interface Report {
  range: { from: string; to: string };
  overview: {
    gmvCents: number;
    paidOrders: number;
    averageOrderCents: number;
    productViews: number;
    newCustomers: number;
    conversionPct: number;
  };
  daily: { date: string; paidOrders: number; gmvCents: number }[];
  products: {
    productId: number;
    title: string;
    spuCode: string | null;
    coverUrl: string | null;
    soldQty: number;
    gmvCents: number;
    grossProfitCents: number;
    paidOrders: number;
    conversionPct: number;
    viewCount: number;
    activeRecord: number;
  }[];
  categories: {
    categoryId: number | null;
    name: string;
    gmvCents: number;
    sharePct: number;
    actualGmvCents: number;
    estimatedGmvCents: number;
    unclassifiedGmvCents: number;
    missingSnapshotGmvCents: number;
    estimatedItemCount: number;
    unclassifiedItemCount: number;
    missingSnapshotItemCount: number;
    source: string;
    sourceLabel: string;
  }[];
  categoryBasis: {
    method: string;
    label: string;
    note: string;
    actualGmvCents: number;
    estimatedGmvCents: number;
    unclassifiedGmvCents: number;
    missingSnapshotGmvCents: number;
    estimatedItemCount: number;
    unclassifiedItemCount: number;
    missingSnapshotItemCount: number;
  };
  lowStock: {
    id: number;
    skuCode: string;
    specSummary: string;
    stock: number;
    threshold: number;
    productId: number;
    title: string;
    coverUrl: string | null;
  }[];
  lowStockCount: number;
}

const shopDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const axisTick = { fill: "var(--lm-muted)", fontSize: 12 };
const tooltipStyle = {
  backgroundColor: "var(--lm-surface)",
  border: "1px solid var(--lm-line)",
  borderRadius: 6,
  boxShadow: "var(--lm-shadow-sm)",
  color: "var(--lm-ink)",
  fontSize: 12,
  padding: "8px 10px",
};
const tooltipLabel = { color: "var(--lm-muted)", fontSize: 12, marginBottom: 4 };
const tooltipItem = { color: "var(--lm-ink-secondary)", fontSize: 12 };
const smallMoney = (value: number) =>
  value >= 1_000_000 ? `${number(value / 1_000_000)}万` : number(value / 100);

function daysAgo(days: number) {
  return {
    from: shopDate.format(Date.now() - days * 86_400_000),
    to: shopDate.format(Date.now()),
  };
}

export default function DashboardPage() {
  const [preset, setPreset] = useState<"7d" | "30d" | "custom">("30d");
  const [range, setRange] = useState(() => daysAgo(29));
  const [rangeError, setRangeError] = useState("");
  const [trendMetric, setTrendMetric] = useState<"gmv" | "orders">("gmv");
  const params = query(range);
  const report = useResource<Report>("/admin/analytics" + params);
  const data = report.data;
  const categorySales = [...(data?.categories.filter((item) => item.gmvCents > 0) ?? [])].sort(
    (a, b) => b.gmvCents - a.gmvCents,
  );
  const hasSales = Boolean(
    data && data.daily.some((item) => item.gmvCents > 0 || item.paidOrders > 0),
  );
  const lowStockAlert = Boolean(data && data.lowStockCount > 0);
  const rangeText = `${range.from} 至 ${range.to}`;
  const dataRangeText = data ? `${data.range.from} 至 ${data.range.to}` : rangeText;
  const overviewRate = data
    ? ratePer100ViewsParts(data.overview.paidOrders, data.overview.productViews)
    : null;
  const lowStockHref = lowStockAlert ? "/admin/products?lowStock=1" : "/admin/products";

  function usePreset(next: "7d" | "30d") {
    setPreset(next);
    setRangeError("");
    setRange(daysAgo(next === "7d" ? 6 : 29));
  }

  return (
    <div className="adc-page adc-page--dashboard">
      <PageHead
        title="经营概览"
        meta="按实付款日期统计 · 北京时间"
        action={<ExportLink href={"/admin/analytics/export.csv" + params} />}
      />

      <section className="adc-dash-board" aria-label="统计周期">
        <div className="adc-toolbar">
          <span className="adc-toolbar-label">
            <CalendarDays size={15} strokeWidth={1.7} aria-hidden="true" />
            统计周期
          </span>
          <div className="adc-segmented" role="group" aria-label="快捷周期">
            <button type="button" aria-pressed={preset === "7d"} onClick={() => usePreset("7d")}>
              近 7 天
            </button>
            <button type="button" aria-pressed={preset === "30d"} onClick={() => usePreset("30d")}>
              近 30 天
            </button>
            <button
              type="button"
              aria-pressed={preset === "custom"}
              onClick={() => {
                setPreset("custom");
                setRangeError("");
              }}
            >
              自定义
            </button>
          </div>
          <FilterForm
            key={`${range.from}:${range.to}`}
            submitLabel="应用"
            apply={(values) => {
              if (!values.from || !values.to) {
                setRangeError("请选择开始与结束日期。");
                return;
              }
              if (values.from > values.to) {
                setRangeError("开始日期不能晚于结束日期，请调整后重新应用。");
                return;
              }
              setRangeError("");
              setPreset("custom");
              setRange({ from: values.from, to: values.to });
            }}
          >
            <input aria-label="开始日期" name="from" type="date" defaultValue={range.from} required />
            <span className="adc-date-sep">至</span>
            <input aria-label="结束日期" name="to" type="date" defaultValue={range.to} required />
          </FilterForm>
          <span className="adc-toolbar-note">当前 {rangeText}</span>
        </div>
        {rangeError && (
          <p className="adc-toolbar-error" role="alert">
            {rangeError}
          </p>
        )}
      </section>

      <Progress {...report} retry={report.reload}>
        {data && (
          <>
            <section className="adc-kpi-board" aria-label="经营表现">
              <div className="adc-kpi-core">
                <div className="adc-kpi">
                  <span className="adc-kpi-label">成交总额</span>
                  <strong className="adc-kpi-value">{money(data.overview.gmvCents)}</strong>
                  <span className="adc-kpi-note">元 · 按实付款日期</span>
                </div>
                <div className="adc-kpi">
                  <span className="adc-kpi-label">已支付订单</span>
                  <strong className="adc-kpi-value">
                    {number(data.overview.paidOrders)}
                    <small className="adc-kpi-unit">笔</small>
                  </strong>
                  <span className="adc-kpi-note">笔 · 付款成功订单</span>
                </div>
                <Link className={"adc-kpi adc-kpi-todo" + (lowStockAlert ? " is-alert" : " is-ok")} to={lowStockHref}>
                  <span className="adc-kpi-label">
                    {lowStockAlert ? (
                      <TriangleAlert size={15} strokeWidth={1.7} aria-hidden="true" />
                    ) : (
                      <CircleCheck size={15} strokeWidth={1.7} aria-hidden="true" />
                    )}
                    低库存待办
                  </span>
                  <strong className="adc-kpi-value">
                    {number(data.lowStockCount)}
                    <small className="adc-kpi-unit">个规格</small>
                  </strong>
                  <span className="adc-kpi-note">
                    {lowStockAlert ? "在售规格库存 ≤ 各自阈值" : "全部在售规格库存正常"}
                    <span className="adc-kpi-action">
                      {lowStockAlert ? "去处理" : "查看库存"}
                      <ArrowRight size={13} strokeWidth={1.7} aria-hidden="true" />
                    </span>
                  </span>
                </Link>
              </div>

              <div className="adc-kpi-strip">
                <div className="adc-metric">
                  <span className="adc-metric-label">平均客单价</span>
                  <span className="adc-metric-value">{money(data.overview.averageOrderCents)}</span>
                  <span className="adc-metric-note">元 / 已支付订单</span>
                </div>
                <div className="adc-metric">
                  <span className="adc-metric-label">商品浏览</span>
                  <span className="adc-metric-value">
                    {number(data.overview.productViews)}
                    <small>次</small>
                  </span>
                  <span className="adc-metric-note">商品详情访问</span>
                </div>
                <div className="adc-metric">
                  <span className="adc-metric-label">新增顾客</span>
                  <span className="adc-metric-value">
                    {number(data.overview.newCustomers)}
                    <small>人</small>
                  </span>
                  <span className="adc-metric-note">同期注册顾客</span>
                </div>
                <div className="adc-metric">
                  <span className="adc-metric-label">{rateMetricLabel}</span>
                  <span className="adc-metric-value">
                    {overviewRate ? (
                      <>
                        {overviewRate.value}
                        <small>{" "}{overviewRate.unit}</small>
                      </>
                    ) : (
                      "—"
                    )}
                  </span>
                  <span className="adc-metric-note">
                    {overviewRate ? "已支付订单 ÷ 详情浏览 × 100" : noViewDataHint}
                  </span>
                </div>
              </div>
              <details className="adc-kpi-help">
                <summary>指标口径说明</summary>
                <p>{ratePer100ViewsExplain}</p>
              </details>
            </section>

            <div className="adc-dash-main">
              <section className="adc-panel adc-trend-panel" aria-labelledby="adc-trend-title">
                <header className="adc-panel-head">
                  <div>
                    <h2 id="adc-trend-title">成交趋势</h2>
                    <p>
                      {trendMetric === "gmv" ? "成交额（元）" : "订单量（笔）"} · {dataRangeText} ·
                      按实付款日期
                    </p>
                  </div>
                  <div className="adc-segmented adc-segmented--small" role="group" aria-label="趋势指标">
                    <button
                      type="button"
                      aria-pressed={trendMetric === "gmv"}
                      onClick={() => setTrendMetric("gmv")}
                    >
                      成交额
                    </button>
                    <button
                      type="button"
                      aria-pressed={trendMetric === "orders"}
                      onClick={() => setTrendMetric("orders")}
                    >
                      订单量
                    </button>
                  </div>
                </header>
                {hasSales ? (
                  <div className="adc-trend-box">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                      <ComposedChart data={data.daily} margin={{ top: 8, right: 10, left: 4, bottom: 4 }}>
                        <CartesianGrid vertical={false} stroke="var(--lm-line-subtle)" strokeDasharray="2 5" />
                        <XAxis
                          dataKey="date"
                          tickFormatter={(value: string) => value.slice(5).replace("-", "/")}
                          minTickGap={24}
                          tick={axisTick}
                          tickLine={false}
                          axisLine={{ stroke: "var(--lm-line)" }}
                        />
                        {trendMetric === "gmv" ? (
                          <YAxis
                            yAxisId="money"
                            tick={axisTick}
                            axisLine={false}
                            tickLine={false}
                            width={58}
                            tickFormatter={(value: number) => `¥${smallMoney(value)}`}
                          />
                        ) : (
                          <YAxis
                            yAxisId="orders"
                            tick={axisTick}
                            axisLine={false}
                            tickLine={false}
                            width={38}
                            allowDecimals={false}
                            tickFormatter={(value: number) => number(value)}
                          />
                        )}
                        <Tooltip
                          contentStyle={tooltipStyle}
                          labelStyle={tooltipLabel}
                          itemStyle={tooltipItem}
                          wrapperStyle={{ outline: "none" }}
                          cursor={{ stroke: "var(--lm-line-strong)", strokeDasharray: "3 3" }}
                          labelFormatter={(value) => String(value)}
                          formatter={(value, label) =>
                            label === "成交额"
                              ? [money(Number(value)), label]
                              : [number(Number(value)), label]
                          }
                        />
                        {trendMetric === "orders" ? (
                          <Bar
                            name="订单量"
                            dataKey="paidOrders"
                            yAxisId="orders"
                            fill="var(--lm-ink-secondary)"
                            radius={[3, 3, 0, 0]}
                            maxBarSize={34}
                            isAnimationActive={false}
                          />
                        ) : (
                          <Line
                            name="成交额"
                            type="linear"
                            dataKey="gmvCents"
                            yAxisId="money"
                            stroke="var(--lm-ink)"
                            strokeWidth={2}
                            dot={false}
                            activeDot={{ r: 4, fill: "var(--lm-brand)", stroke: "var(--lm-surface)", strokeWidth: 2 }}
                            isAnimationActive={false}
                          />
                        )}
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="adc-chart-empty" role="status">
                    <ChartNoAxesCombined size={24} strokeWidth={1.5} aria-hidden="true" />
                    <strong>所选周期内没有成交记录</strong>
                    <span>按实付款日期统计，尚未产生已支付订单。可切换周期，或先去订单管理确认付款状态。</span>
                  </div>
                )}
              </section>

              <section className="adc-panel adc-category-panel" aria-labelledby="adc-category-title">
                <header className="adc-panel-head">
                  <div>
                    <h2 id="adc-category-title">品类贡献</h2>
                    <p>按付款时一级分类快照 · 占比与金额</p>
                  </div>
                </header>
                {categorySales.length > 0 ? (
                  <ul className="adc-bars">
                    {categorySales.map((item) => (
                      <li key={`${item.categoryId ?? "none"}:${item.name}`}>
                        <span className="adc-bar-name" title={`${item.name} · ${item.sourceLabel}`}>
                          {item.name}
                          {item.estimatedGmvCents > 0 && <small className="adc-bar-flag">估算</small>}
                          {item.missingSnapshotGmvCents > 0 && <small className="adc-bar-flag">缺快照</small>}
                        </span>
                        <span className="adc-bar-track" aria-hidden="true">
                          <span
                            className="adc-bar-fill"
                            style={{ width: `${Math.max(2, Math.min(100, item.sharePct))}%` }}
                          />
                        </span>
                        <span className="adc-bar-value">
                          <strong>{number(item.sharePct)}%</strong>
                          <small>{money(item.gmvCents)}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="adc-inline-empty">该周期没有成交记录，暂无品类贡献。</p>
                )}
                <p className="adc-panel-foot">
                  {data.categoryBasis.note}
                  {data.categoryBasis.estimatedGmvCents > 0 &&
                    ` 本周期迁移估算 ${money(data.categoryBasis.estimatedGmvCents)}（${number(data.categoryBasis.estimatedItemCount)} 项）。`}
                  {data.categoryBasis.unclassifiedGmvCents > 0 &&
                    ` 迁移未归类 ${money(data.categoryBasis.unclassifiedGmvCents)}（${number(data.categoryBasis.unclassifiedItemCount)} 项）。`}
                  {data.categoryBasis.missingSnapshotGmvCents > 0 &&
                    ` 缺少快照 ${money(data.categoryBasis.missingSnapshotGmvCents)}（${number(data.categoryBasis.missingSnapshotItemCount)} 项）仍计入总额。`}
                  只统计已支付订单；未成交的分类不显示。
                </p>
              </section>
            </div>

            <div className="adc-dash-lower">
              <section className="adc-panel adc-lowstock-panel" id="adm-low-stock-panel" aria-labelledby="adc-lowstock-title">
                <header className="adc-panel-head">
                  <div>
                    <h2 id="adc-lowstock-title">低库存预警</h2>
                    <p>
                      {lowStockAlert
                        ? `${number(data.lowStockCount)} 个在售规格低于或等于各自阈值`
                        : "全部在售规格库存正常"}
                    </p>
                  </div>
                  <Link className="adc-text-link" to={lowStockHref}>
                    {lowStockAlert ? "处理全部" : "查看商品"}
                    <ArrowRight size={14} strokeWidth={1.7} aria-hidden="true" />
                  </Link>
                </header>
                {data.lowStock.length > 0 ? (
                  <>
                    <ul className="adc-stock-list">
                      {data.lowStock.map((item) => (
                        <li key={item.id}>
                          <Link
                            className="adc-stock-item"
                            to={`/admin/products?lowStock=1&edit=${item.productId}`}
                          >
                            <span className="adc-thumb adc-thumb--sm">
                              <ProductPhoto product={{ coverUrl: item.coverUrl }} />
                            </span>
                            <span className="adc-stock-copy">
                              <strong>{item.title}</strong>
                              <small>
                                {item.specSummary} · {item.skuCode}
                              </small>
                            </span>
                            <span className="adc-stock-pill">
                              余 {number(item.stock)}
                              <small>阈值 {number(item.threshold)}</small>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    <p className="adc-panel-foot">
                      仅列示库存最紧缺的 {data.lowStock.length} 项；点「处理全部」查看全部{" "}
                      {number(data.lowStockCount)} 项。
                    </p>
                  </>
                ) : (
                  <p className="adc-inline-empty adc-inline-empty--ok">
                    <CircleCheck size={17} strokeWidth={1.7} aria-hidden="true" />
                    所有在售规格库存均高于预警阈值，无需补货。
                  </p>
                )}
              </section>

              <section className="adc-panel adc-top-panel" aria-labelledby="adc-top-title">
                <header className="adc-panel-head">
                  <div>
                    <h2 id="adc-top-title">销售排行 Top 10</h2>
                    <p>按实付成交额降序 · 销量与估算毛利</p>
                  </div>
                  <Link className="adc-text-link" to="/admin/products">
                    商品管理
                    <ArrowRight size={14} strokeWidth={1.7} aria-hidden="true" />
                  </Link>
                </header>
                <div className="adc-table">
                  <DataTable
                    headers={["商品", "销量", "成交额", "估算毛利", rateMetricShortLabel]}
                    align={["left", "right", "right", "right", "right"]}
                    empty="该周期没有成交商品。"
                    body={data.products.map((item) => [
                      item.activeRecord ? (
                        <Link className="adc-product" to={`/admin/products?edit=${item.productId}`}>
                          <span className="adc-thumb adc-thumb--sm">
                            <ProductPhoto product={item} />
                          </span>
                          <span className="adc-product-copy">
                            <strong>{item.title}</strong>
                            <small>{item.spuCode}</small>
                          </span>
                        </Link>
                      ) : (
                        <span className="adc-product">
                          <span className="adc-thumb adc-thumb--sm">
                            <ProductPhoto product={item} />
                          </span>
                          <span className="adc-product-copy">
                            <strong>{item.title}</strong>
                            <small>已归档</small>
                          </span>
                        </span>
                      ),
                      number(item.soldQty),
                      money(item.gmvCents),
                      money(item.grossProfitCents),
                      formatRatePer100Views(item.paidOrders, item.viewCount),
                    ])}
                  />
                </div>
              </section>
            </div>
          </>
        )}
      </Progress>
    </div>
  );
}
