import { app } from "./app.ts";
import { pool } from "./config/db.ts";
import { getHttpOptions } from "./config/env.ts";
import { startOrderSweep } from "./jobs/expireOrders.job.ts";

const { host, port } = getHttpOptions();
const server = app.listen(port, host, (error) => {
  if (error) throw error;
  console.log(`落木 API 已启动，访问 http://${host}:${port}/api/health`);
});
const stopOrderSweep = startOrderSweep();

async function shutdown() {
  await Promise.all([stopOrderSweep(), new Promise<void>((resolve) => server.close(() => resolve()))]);
  await pool.end();
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
