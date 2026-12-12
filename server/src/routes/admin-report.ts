import { Router } from "express";
import { parse } from "../middlewares/http.ts";
import { getReport, reportRange } from "../services/report.service.ts";
import { downloadCsv } from "../utils/csv.ts";
import { reportCsvHeader, reportCsvRows } from "../utils/reportCsv.ts";

export const adminReportRouter = Router();
adminReportRouter.get("/analytics", async (request, response) => {
  response.json(await getReport(parse(reportRange, request.query)));
});
adminReportRouter.get("/analytics/export.csv", async (request, response) => {
  const report = await getReport(parse(reportRange, request.query));
  downloadCsv(response, `luomu-report-${report.range.from}.csv`, reportCsvHeader, reportCsvRows(report));
});
for (const section of ["overview", "daily", "products", "categories"] as const) {
  adminReportRouter.get("/analytics/" + section, async (request, response) => {
    const report = await getReport(parse(reportRange, request.query));
    response.json(report[section]);
  });
}
