import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChartNoAxesCombined,
  CircleCheck,
  CircleDollarSign,
  Eye,
  Package,
  ShoppingBag,
  TriangleAlert,
  Users,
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
import { query, useResource } from "../../lib/api";
import {
  DataTable,
  ExportLink,
  FilterForm,
  money,
  number,
  PageHead,
  Progress,
  Thumbnail,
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
    conversionPct: number;
    viewCount: number;
    activeRecord: number;
  }[];
  categories: { categoryId: number | null; name: string; gmvCents: number; sharePct: number }[];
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

const donutPalette = ["#18181b", "#3f3f46", "#52525b", "#71717a", "#a1a1aa", "#d4d4d8"];
const shopDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const axisStyle = { fill: "#5c5c66", fontSize: 11 };
const tooltipStyle = {
  backgroundColor: "#ffffff",
  border: "1px solid #e4e4e7",
  borderRadius: 6,
  boxShadow: "0 8px 24px -6px rgb(24 24 27 / 12%)",
  color: "#18181b",
  fontSize: 12,
  padding: "8px 10px",
};
const tooltipLabel = { color: "#5c5c66", fontSize: 12, marginBottom: 4 };
const tooltipItem = { color: "#3f3f46", fontSize: 12 };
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
  const [trendMetric, setTrendMetric] = useState<"gmv" | "orders">("gmv");
  const params = query(range);
  const report = useResource<Report>("/admin/analytics" + params);
  const data = report.data;
  const categorySales = [...(data?.categories.filter((item) => item.gmvCents > 0) ?? [])].sort(
    (a, b) => b.gmvCents - a.gmvCents,
  );

  const primaryMetrics = data
    ? [
        { name: "成交总额", value: money(data.overview.gmvCents), Icon: CircleDollarSign },
        { name: "已支付订单", value: `${number(data.overview.paidOrders)} 笔`, Icon: ShoppingBag },
      ]
    : [];
  const secondaryMetrics = data
    ? [
        { name: "平均客单价", value: money(data.overview.averageOrderCents), Icon: Package },
        { name: "商品浏览", value: number(data.overview.productViews), Icon: Eye },
        { name: "新增顾客", value: number(data.overview.newCustomers), Icon: Users },
        { name: "下单转化率", value: `${number(data.overview.conversionPct)}%`, Icon: ChartNoAxesCombined },
      ]
    : [];

  return (
    <>
      <PageHead
        title="经营概览"
        description="追踪成交趋势、品类占比、热销商品与低库存预警。"
        action={<ExportLink href={"/admin/analytics/export.csv" + params} />}
      />

      <div className="adm-surface adm-dash-bar">
        <div className="adm-range-title">
          <CalendarDays size={16} aria-hidden="true" />
          <span>统计周期</span>
        </div>
        <div className="adm-presets" role="group" aria-label="快捷周期">
          <button
            type="button"
            className="adm-btn compact adm-preset"
            aria-pressed={preset === "7d"}
            onClick={() => {
              setPreset("7d");
              setRange(daysAgo(6));
            }}
          >
            近 7 天
          </button>
          <button
            type="button"
            className="adm-btn compact adm-preset"
            aria-pressed={preset === "30d"}
            onClick={() => {
              setPreset("30d");
              setRange(daysAgo(29));
            }}
          >
            近 30 天
          </button>
        </div>
        <FilterForm
          key={`${range.from}:${range.to}`}
          apply={(values) => {
            setPreset("custom");
            setRange({ from: values.from, to: values.to });
          }}
        >
          <input aria-label="开始日期" name="from" type="date" defaultValue={range.from} required />
          <span className="adm-sep">至</span>
          <input aria-label="结束日期" name="to" type="date" defaultValue={range.to} required />
        </FilterForm>
        <span className="adm-tz">北京时间</span>
      </div>

      <Progress {...report} retry={report.reload}>
        {data && (
          <>
            <section className="adm-surface adm-kpi-band" aria-label="经营表现">
              <div className="adm-kpi-primary">
                {primaryMetrics.map(({ name, value, Icon }) => (
                  <div key={name} className="adm-kpi">
                    <div className="adm-kpi-top">
                      <span>{name}</span>
                      <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <div className="adm-kpi-secondary">
                {secondaryMetrics.map(({ name, value, Icon }) => (
                  <div key={name} className="adm-kpi">
                    <div className="adm-kpi-top">
                      <span>{name}</span>
                      <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
            </section>

            <section
              className={
                data.lowStockCount > 0 ? "adm-surface adm-todo is-alert" : "adm-surface adm-todo is-ok"
              }
              aria-label={data.lowStockCount > 0 ? "待处理事项" : "库存状态"}
            >
              {data.lowStockCount > 0 ? (
                <TriangleAlert size={18} aria-hidden="true" className="adm-todo-icon" />
              ) : (
                <CircleCheck size={18} aria-hidden="true" className="adm-todo-icon" />
              )}
              <div className="adm-todo-copy">
                <h2>{data.lowStockCount > 0 ? "待处理事项 · 低库存" : "库存状态正常"}</h2>
                <p>
                  {data.lowStockCount > 0
                    ? `${number(data.lowStockCount)} 个在售规格库存低于或等于各自预警阈值，建议优先补货。`
                    : "暂无低库存规格，全部在售规格库存高于各自预警阈值。"}
                </p>
              </div>
              <Link
                className="adm-btn"
                to={data.lowStockCount > 0 ? "/admin/products?lowStock=1" : "/admin/products"}
              >
                {data.lowStockCount > 0 ? "处理低库存" : "查看商品库存"}{" "}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </section>

            <div className="adm-dash-main">
              <section className="adm-surface adm-panel">
                <header className="adm-panel-head">
                  <div>
                    <h2>成交趋势</h2>
                    <p>
                      {trendMetric === "gmv" ? "成交额（元）· " : "订单量（笔）· "}
                      按实际付款日期汇总
                    </p>
                  </div>
                  <div className="adm-chart-toggle" role="group" aria-label="趋势指标">
                    <button
                      type="button"
                      className="adm-btn compact adm-chart-metric"
                      aria-pressed={trendMetric === "gmv"}
                      onClick={() => setTrendMetric("gmv")}
                    >
                      成交额
                    </button>
                    <button
                      type="button"
                      className="adm-btn compact adm-chart-metric"
                      aria-pressed={trendMetric === "orders"}
                      onClick={() => setTrendMetric("orders")}
                    >
                      订单量
                    </button>
                  </div>
                </header>
                <div className="adm-trend-box">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <ComposedChart
                      data={data.daily}
                      margin={{ top: 8, right: 6, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid vertical={false} stroke="#ececef" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(value: string) => value.slice(5).replace("-", "/")}
                        minTickGap={24}
                        tick={axisStyle}
                        tickLine={false}
                        axisLine={false}
                      />
                      {trendMetric === "gmv" ? (
                        <YAxis
                          yAxisId="money"
                          tick={axisStyle}
                          axisLine={false}
                          tickLine={false}
                          width={56}
                          tickFormatter={(value: number) => `¥${smallMoney(value)}`}
                        />
                      ) : (
                        <YAxis
                          yAxisId="orders"
                          tick={axisStyle}
                          axisLine={false}
                          tickLine={false}
                          width={36}
                          allowDecimals={false}
                          tickFormatter={(value: number) => number(value)}
                        />
                      )}
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={tooltipLabel}
                        itemStyle={tooltipItem}
                        wrapperStyle={{ outline: "none" }}
                        cursor={{ stroke: "#d4d4d8", strokeDasharray: "3 3" }}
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
                          fill="#3f3f46"
                          radius={[3, 3, 0, 0]}
                          maxBarSize={32}
                          isAnimationActive={false}
                        />
                      ) : (
                        <Line
                          name="成交额"
                          type="monotone"
                          dataKey="gmvCents"
                          yAxisId="money"
                          stroke="#18181b"
                          strokeWidth={2.2}
                          dot={false}
                          activeDot={{ r: 4, fill: "#c23a2b" }}
                          isAnimationActive={false}
                        />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <div className="adm-dash-side">
                <section className="adm-surface adm-panel">
                  <header className="adm-panel-head">
                    <div>
                      <h2>品类贡献</h2>
                      <p>按实付成交额降序 · 占比与成交额</p>
                    </div>
                  </header>
                  {data.overview.gmvCents > 0 && categorySales.length > 0 ? (
                    <ul className="adm-cat-bars">
                      {categorySales.map((item, index) => (
                        <li key={item.name}>
                          <span className="adm-cat-name">{item.name}</span>
                          <span className="adm-cat-track" aria-hidden="true">
                            <span
                              className="adm-cat-fill"
                              style={{
                                width: `${Math.max(0, Math.min(100, item.sharePct))}%`,
                                backgroundColor: donutPalette[index % donutPalette.length],
                              }}
                            />
                          </span>
                          <strong className="adm-cat-value">
                            {number(item.sharePct)}% · {money(item.gmvCents)}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="adm-empty-box">该时段暂无成交记录。</div>
                  )}
                </section>

                <section className="adm-surface adm-panel adm-stock-panel" id="adm-low-stock-panel">
                  <header className="adm-panel-head">
                    <div>
                      <h2>低库存预警</h2>
                      <p>
                        {data.lowStockCount > 0
                          ? `${number(data.lowStockCount)} 个在售规格低于或等于各自阈值`
                          : "全部在售规格库存正常"}
                      </p>
                    </div>
                    <Link
                      className="adm-text-btn"
                      to={data.lowStockCount > 0 ? "/admin/products?lowStock=1" : "/admin/products"}
                    >
                      {data.lowStockCount > 0 ? "处理全部" : "查看商品"}{" "}
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </header>
                  {data.lowStock.length > 0 ? (
                    <>
                      <ul className="adm-stock-list">
                        {data.lowStock.slice(0, 5).map((item) => (
                          <li key={item.id}>
                            <Link
                              className="adm-item-cell"
                              to={`/admin/products?lowStock=1&edit=${item.productId}`}
                            >
                              <Thumbnail src={item.coverUrl} />
                              <span>
                                <strong>{item.title}</strong>
                                <small>
                                  {item.specSummary} · {item.skuCode}
                                </small>
                              </span>
                            </Link>
                            <span className="adm-stock-pill">
                              余 {number(item.stock)} / 阈值 {number(item.threshold)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {data.lowStockCount > 5 && (
                        <p className="adm-stock-more">
                          仅列示库存最紧缺的前 5 项，点右上角筛选全部 {number(data.lowStockCount)} 项。
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="adm-empty-box">当前没有低库存规格。</div>
                  )}
                </section>
              </div>
            </div>

              <section className="adm-surface adm-panel adm-sales-panel">
                <header className="adm-panel-head">
                  <div>
                    <h2>销售排行 Top 10</h2>
                    <p>按成交额降序统计</p>
                  </div>
                  <Link className="adm-text-btn" to="/admin/products">
                    商品管理 <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </header>
                <DataTable
                  headers={["商品", "销量", "成交额", "估算毛利", "转化率"]}
                  align={["left", "right", "right", "right", "right"]}
                  body={data.products.map((item) => [
                    item.activeRecord ? (
                      <Link className="adm-item-cell" to={`/admin/products?edit=${item.productId}`}>
                        <Thumbnail src={item.coverUrl} />
                        <span>
                          <strong>{item.title}</strong>
                          <small>{item.spuCode}</small>
                        </span>
                      </Link>
                    ) : (
                      <span className="adm-item-cell">
                        <Thumbnail src={item.coverUrl} />
                        <span>
                          <strong>{item.title}</strong>
                          <small>已归档</small>
                        </span>
                      </span>
                    ),
                    number(item.soldQty),
                    money(item.gmvCents),
                    money(item.grossProfitCents),
                    `${number(item.conversionPct)}%`,
                  ])}
                />
              </section>
          </>
        )}
      </Progress>
    </>
  );
}
