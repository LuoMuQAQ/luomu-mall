import { useState } from "react";
import { ArrowRight, CalendarDays, ChartNoAxesCombined, CircleDollarSign, Eye, Package, ShoppingBag, Users } from "lucide-react";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Link } from "react-router";
import { query, useResource } from "../../lib/api";
import { DataTable, ExportLink, FilterForm, heading, money, number, Progress, Thumbnail } from "./ui";

interface Report {
  range: { from: string; to: string };
  overview: { gmvCents: number; paidOrders: number; averageOrderCents: number; productViews: number; newCustomers: number; conversionPct: number };
  daily: { date: string; paidOrders: number; gmvCents: number }[];
  products: { productId: number; title: string; spuCode: string | null; coverUrl: string | null; soldQty: number;
    gmvCents: number; grossProfitCents: number; conversionPct: number; viewCount: number; activeRecord: number }[];
  categories: { categoryId: number | null; name: string; gmvCents: number; sharePct: number }[];
  lowStock: { id: number; skuCode: string; specSummary: string; stock: number; threshold: number; productId: number; title: string; coverUrl: string | null }[];
  lowStockCount: number;
}
const palette = ["#18181b", "#3f3f46", "#52525b", "#71717a", "#a1a1aa", "#d4d4d8"];
const shopDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const axis = { fill: "var(--admin-axis)", fontSize: 11 };
const tooltipContent = {
  backgroundColor: "var(--lm-surface)",
  border: "1px solid var(--lm-line)",
  borderRadius: 6,
  boxShadow: "var(--lm-shadow-md)",
  color: "var(--lm-ink)",
  fontSize: 12,
  padding: "8px 10px",
};
const tooltipLabel = { color: "var(--lm-muted)", fontSize: 12, marginBottom: 4 };
const tooltipItems = { color: "var(--lm-ink-secondary)", fontSize: 12 };
const tooltipWrapper = { outline: "none" };
const smallMoney = (value: number) => value >= 1_000_000 ? `${number(value / 1_000_000)}万` : number(value / 100);

export default function DashboardPage() {
  const [range, setRange] = useState(() => ({
    from: shopDate.format(Date.now() - 29 * 86_400_000), to: shopDate.format(Date.now()),
  }));
  const params = query(range);
  const report = useResource<Report>("/admin/analytics" + params);
  const data = report.data;
  const categorySales = data?.categories.filter((item) => item.gmvCents > 0) ?? [];
  const metrics = data ? [
    { name: "成交总额", value: money(data.overview.gmvCents), Icon: CircleDollarSign },
    { name: "已支付订单", value: number(data.overview.paidOrders), Icon: ShoppingBag },
    { name: "平均客单价", value: money(data.overview.averageOrderCents), Icon: Package },
    { name: "商品浏览", value: number(data.overview.productViews), Icon: Eye },
    { name: "新增顾客", value: number(data.overview.newCustomers), Icon: Users },
    { name: "下单转化率", value: `${number(data.overview.conversionPct)}%`, Icon: ChartNoAxesCombined },
  ] : [];
  return <>
    {heading("经营概览", "查看成交趋势、品类表现和待补货规格。", <ExportLink href={"/admin/analytics/export.csv" + params} />)}
    <div className="dashboard-controls">
      <div className="range-label"><CalendarDays size={17} />统计周期</div>
      <FilterForm apply={(values) => setRange({ from: values.from, to: values.to })}>
        <label className="date-filter"><span className="sr-only">开始日期</span><input aria-label="开始日期" name="from" type="date" defaultValue={range.from} required /></label>
        <span className="dash-separator">至</span>
        <label className="date-filter"><span className="sr-only">结束日期</span><input aria-label="结束日期" name="to" type="date" defaultValue={range.to} required /></label>
      </FilterForm>
      <span className="timezone">北京时间</span>
    </div>
    <Progress {...report} retry={report.reload}>
      {data && <>
        <section className="surface metric-band" aria-label="经营指标">
          {metrics.map(({ name, value, Icon }) => <div key={name} className="metric">
            <div><span>{name}</span><Icon size={17} strokeWidth={1.8} /></div><strong>{value}</strong>
          </div>)}
        </section>
        <div className="dashboard-grid">
          <section className="surface chart-panel trend-panel">
            <header className="panel-heading"><div><h2>成交趋势</h2><p>按实际付款日统计</p></div>
              <div className="chart-key"><span><i className="key-line" />成交额</span><span><i className="key-bar" />订单量</span></div>
            </header>
            <div className="trend-chart">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <ComposedChart data={data.daily} margin={{ top: 9, right: 4, left: 4, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke="var(--lm-soft-hover)" strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={(value: string) => value.slice(5).replace("-", "/")} minTickGap={24} tick={axis} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="money" tick={axis} axisLine={false} tickLine={false} width={48} tickFormatter={smallMoney} />
                  <YAxis yAxisId="orders" orientation="right" tick={axis} axisLine={false} tickLine={false} width={28} allowDecimals={false} />
                  <Tooltip contentStyle={tooltipContent} labelStyle={tooltipLabel} itemStyle={tooltipItems} wrapperStyle={tooltipWrapper} cursor={{ stroke: "var(--lm-line-strong)", strokeDasharray: "3 3" }} labelFormatter={(value) => String(value)} formatter={(value, label) => label === "成交额" ? [money(Number(value)), label] : [number(Number(value)), label]} />
                  <Bar name="订单量" dataKey="paidOrders" yAxisId="orders" fill="var(--lm-line-strong)" radius={[4, 4, 0, 0]} maxBarSize={30} isAnimationActive={false} />
                  <Line name="成交额" type="monotone" dataKey="gmvCents" yAxisId="money" stroke="var(--lm-ink)" strokeWidth={2.3} dot={false} activeDot={{ r: 4, fill: "var(--lm-promo)" }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>
          <section className="surface chart-panel category-panel">
            <header className="panel-heading"><div><h2>品类贡献</h2><p>按成交额占比</p></div></header>
            {data.overview.gmvCents > 0 ? <>
              <div className="donut">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <PieChart><Pie data={categorySales} dataKey="gmvCents" nameKey="name"
                    outerRadius="93%" innerRadius="73%" stroke="var(--lm-surface)" strokeWidth={2} isAnimationActive={false}>
                    {categorySales.map((item, index) => <Cell key={item.name} fill={palette[index % palette.length]} />)}
                  </Pie><Tooltip contentStyle={tooltipContent} labelStyle={tooltipLabel} itemStyle={tooltipItems} wrapperStyle={tooltipWrapper} formatter={(value) => money(Number(value))} /></PieChart>
                </ResponsiveContainer>
                <div className="donut-label"><strong>{number(categorySales.length)}</strong><span>成交品类</span></div>
              </div>
              <ul className="category-legend">
                {categorySales.map((item, index) => <li key={item.name}>
                  <span><svg width="8" height="8" aria-hidden="true"><rect width="8" height="8" rx="2" fill={palette[index % palette.length]} /></svg>{item.name}</span><strong>{number(item.sharePct)}%</strong>
                </li>)}
              </ul>
            </> : <div className="empty">该时段没有成交记录。</div>}
          </section>
          <section className="surface chart-panel">
            <header className="panel-heading"><div><h2>销售排行</h2><p>成交额排名前 10 的商品</p></div><Link className="text-button" to="/admin/products">商品管理 <ArrowRight size={15} /></Link></header>
            <DataTable headers={["商品", "销量", "成交额", "估算毛利", "转化率"]} body={data.products.map((item) => [
              item.activeRecord ? <Link className="item-with-image" to={`/admin/products?edit=${item.productId}`}><Thumbnail src={item.coverUrl} />
                <span><strong>{item.title}</strong><small>{item.spuCode}</small></span></Link> :
                <span className="item-with-image"><Thumbnail src={item.coverUrl} /><span><strong>{item.title}</strong><small>已归档</small></span></span>,
              number(item.soldQty), money(item.gmvCents), money(item.grossProfitCents), number(item.conversionPct) + "%",
            ])} />
          </section>
          <section className="surface chart-panel inventory">
            <header className="panel-heading"><div><h2>低库存</h2><p>{number(data.lowStockCount)} 个在售规格达到预警线</p></div><Package size={20} className="quiet-icon" /></header>
            {data.lowStock.length ? <ul>{data.lowStock.map((item) => <li key={item.id}>
              <Link className="item-with-image" to={`/admin/products?edit=${item.productId}`}><Thumbnail src={item.coverUrl} />
                <span><strong>{item.title}</strong><small>{item.specSummary} · {item.skuCode}</small></span></Link>
              <span className="stock-count">{number(item.stock)} 件</span>
            </li>)}</ul> : <div className="empty">当前没有低库存规格。</div>}
          </section>
        </div>
      </>}
    </Progress>
  </>;
}
