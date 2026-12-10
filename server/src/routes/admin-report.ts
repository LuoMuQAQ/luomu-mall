import { Router } from "express";
import { parse } from "../middlewares/http.ts";
import { getReport, reportRange } from "../services/report.service.ts";
import { downloadCsv } from "../utils/csv.ts";

export const adminReportRouter = Router();
adminReportRouter.get("/analytics", async (request, response) => {
  response.json(await getReport(parse(reportRange, request.query)));
});
adminReportRouter.get("/analytics/export.csv", async (request, response) => {
  const report = await getReport(parse(reportRange, request.query));
  downloadCsv(response, `luomu-report-${report.range.from}.csv`, ["类型", "名称或日期", "实付金额（分）", "已支付订单", "销量", "估算毛利（分）", "浏览量", "转化率或占比（%）"], [
    ["汇总", `${report.range.from} 至 ${report.range.to}`, report.overview.gmvCents, report.overview.paidOrders, null, null, report.overview.productViews, report.overview.conversionPct],
    ...report.daily.map((item) => ["每日", item.date, item.gmvCents, item.paidOrders, null, null, null, null]),
    ...report.products.map((item) => ["商品", item.title, item.gmvCents, item.paidOrders, item.soldQty, item.grossProfitCents, item.viewCount, item.conversionPct]),
    ...report.categories.map((item) => ["分类", item.name, item.gmvCents, null, null, null, null, item.sharePct]),
  ]);
});
for (const section of ["overview", "daily", "products", "categories"] as const) {
  adminReportRouter.get("/analytics/" + section, async (request, response) => {
    const report = await getReport(parse(reportRange, request.query));
    response.json(report[section]);
  });
}
