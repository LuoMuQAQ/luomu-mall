import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChartNoAxesCombined,
  CircleDollarSign,
  Eye,
  Package,
  ShoppingBag,
  Users,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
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
  const params = query(range);
  const report = useResource<Report>("/admin/analytics" + params);
  const data = report.data;
  const categorySales = data?.categories.filter((item) => item.gmvCents > 0) ?? [];

  const metrics = data
    ? [
        { name: "成交总额", value: money(data.overview.gmvCents), Icon: CircleDollarSign },
        { name: "已支付订单", value: number(data.overview.paidOrders), Icon: ShoppingBag },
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
            <section className="adm-surface adm-kpi-band" aria-label="核心经营指标">
              {metrics.map(({ name, value, Icon }) => (
                <div key={name} className="adm-kpi">
                  <div className="adm-kpi-top">
                    <span>{name}</span>
                    <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                  </div>
                  <strong>{value}</strong>
                </div>
              ))}
            </section>

            <div className="adm-dash-grid">
              <section className="adm-surface adm-panel">
                <header className="adm-panel-head">
                  <div>
                    <h2>成交趋势</h2>
                    <p>按实际付款日期汇总</p>
                  </div>
                  <div className="adm-chart-key">
                    <span>
                      <i className="key-line" /> 成交额
                    </span>
                    <span>
                      <i className="key-bar" /> 订单量
                    </span>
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
                      <YAxis
                        yAxisId="money"
                        tick={axisStyle}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                        tickFormatter={smallMoney}
                      />
                      <YAxis
                        yAxisId="orders"
                        orientation="right"
                        tick={axisStyle}
                        axisLine={false}
                        tickLine={false}
                        width={28}
                        allowDecimals={false}
                      />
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
                      <Bar
                        name="订单量"
                        dataKey="paidOrders"
                        yAxisId="orders"
                        fill="#d4d4d8"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={28}
                        isAnimationActive={false}
                      />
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
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="adm-surface adm-panel adm-donut-panel">
                <header className="adm-panel-head">
                  <div>
                    <h2>品类贡献</h2>
                    <p>按实付成交额占比</p>
                  </div>
                </header>
                {data.overview.gmvCents > 0 ? (
                  <>
                    <div className="adm-donut">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <PieChart>
                          <Pie
                            data={categorySales}
                            dataKey="gmvCents"
                            nameKey="name"
                            outerRadius="92%"
                            innerRadius="72%"
                            stroke="#ffffff"
                            strokeWidth={2}
                            isAnimationActive={false}
                          >
                            {categorySales.map((item, index) => (
                              <Cell
                                key={item.name}
                                fill={donutPalette[index % donutPalette.length]}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={tooltipStyle}
                            labelStyle={tooltipLabel}
                            itemStyle={tooltipItem}
                            wrapperStyle={{ outline: "none" }}
                            formatter={(value) => money(Number(value))}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="adm-donut-center">
                        <strong>{number(categorySales.length)}</strong>
                        <span>成交品类</span>
                      </div>
                    </div>
                    <ul className="adm-cat-legend">
                      {categorySales.map((item, index) => (
                        <li key={item.name}>
                          <span>
                            <svg width="8" height="8" aria-hidden="true">
                              <rect
                                width="8"
                                height="8"
                                rx="2"
                                fill={donutPalette[index % donutPalette.length]}
                              />
                            </svg>
                            {item.name}
                          </span>
                          <strong>{number(item.sharePct)}%</strong>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <div className="adm-empty-box">该时段暂无成交记录。</div>
                )}
              </section>

              <section className="adm-surface adm-panel">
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

              <section className="adm-surface adm-panel adm-stock-panel">
                <header className="adm-panel-head">
                  <div>
                    <h2>低库存预警</h2>
                    <p>{number(data.lowStockCount)} 个在售规格低于阈值</p>
                  </div>
                  <Package size={18} className="adm-muted-icon" aria-hidden="true" />
                </header>
                {data.lowStock.length > 0 ? (
                  <ul className="adm-stock-list">
                    {data.lowStock.map((item) => (
                      <li key={item.id}>
                        <Link className="adm-item-cell" to={`/admin/products?edit=${item.productId}`}>
                          <Thumbnail src={item.coverUrl} />
                          <span>
                            <strong>{item.title}</strong>
                            <small>
                              {item.specSummary} · {item.skuCode}
                            </small>
                          </span>
                        </Link>
                        <span className="adm-stock-pill">{number(item.stock)} 件</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="adm-empty-box">当前没有低库存规格。</div>
                )}
              </section>
            </div>
          </>
        )}
      </Progress>
    </>
  );
}
