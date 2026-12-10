import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { pool } from "./config/db.ts";

export const app = express();
app.disable("x-powered-by");
app.use(express.json());

app.get("/api/health", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    await pool.execute("SELECT 1");
    response.json({ status: "ok", database: "ok" });
  } catch {
    response.status(503).json({ status: "unavailable", database: "unavailable" });
  }
});

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "接口不存在。" });
});

const uploads = fileURLToPath(new URL("../uploads/", import.meta.url));
app.use("/uploads", express.static(uploads));
app.use("/uploads", (_request, response) => {
  response.sendStatus(404);
});

const client = fileURLToPath(new URL("../../client/dist/", import.meta.url));
const index = fileURLToPath(new URL("../../client/dist/index.html", import.meta.url));
if (process.env.NODE_ENV === "production" && existsSync(index)) {
  app.use(express.static(client));
  app.get("/{*path}", (_request, response) => response.sendFile(index));
}
