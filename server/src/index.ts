import { app } from "./app.ts";
import { getHttpOptions } from "./config/env.ts";

const { host, port } = getHttpOptions();
app.listen(port, host, (error) => {
  if (error) throw error;
  console.log(`落木 API 已启动，访问 http://${host}:${port}/api/health`);
});
