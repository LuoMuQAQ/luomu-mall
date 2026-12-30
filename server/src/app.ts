import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { pool } from "./config/db.ts";
import { readInteger } from "./config/env.ts";
import { optionalAuth } from "./middlewares/auth.ts";
import { handleError, requireSameOrigin } from "./middlewares/http.ts";
import { addressesRouter } from "./routes/addresses.ts";
import { adminRouter } from "./routes/admin.ts";
import { authRouter } from "./routes/auth.ts";
import { cartRouter } from "./routes/cart.ts";
import { catalogRouter } from "./routes/catalog.ts";
import { favoritesRouter } from "./routes/favorites.ts";
import { ordersRouter } from "./routes/orders.ts";
import { reviewsRouter } from "./routes/reviews.ts";

export const app = express();
app.disable("x-powered-by");
const production = process.env.NODE_ENV === "production";
app.set("trust proxy", readInteger("TRUST_PROXY_HOPS", 0, 0, 5));
app.use(helmet({
  strictTransportSecurity: production ? undefined : false,
  contentSecurityPolicy: { directives: { upgradeInsecureRequests: production ? [] : null } },
}));

app.get("/api/health", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    await pool.execute("SELECT 1");
    response.json({ status: "ok", database: "ok" });
  } catch {
    response.status(503).json({ status: "unavailable", database: "unavailable" });
  }
});

const api = express.Router();
api.use((_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
}, requireSameOrigin, express.json({ limit: "64kb" }));
api.use("/admin", optionalAuth("admin"), adminRouter);
api.use(optionalAuth("store"));
api.use("/auth", authRouter);
api.use("/catalog", catalogRouter);
api.use("/cart", cartRouter);
api.use("/addresses", addressesRouter);
api.use("/orders", ordersRouter);
api.use("/favorites", favoritesRouter);
api.use("/reviews", reviewsRouter);
api.use((_request, response) => {
  response.status(404).json({ code: "NOT_FOUND", error: "接口不存在。" });
});
app.use("/api", api);

const uploads = fileURLToPath(new URL("../uploads/", import.meta.url));
app.use("/uploads", express.static(uploads, { dotfiles: "ignore" }));
app.use("/uploads", (_request, response) => {
  response.sendStatus(404);
});

const client = fileURLToPath(new URL("../../client/dist/", import.meta.url));
const index = fileURLToPath(new URL("../../client/dist/index.html", import.meta.url));
if (production && existsSync(index)) {
  app.use(express.static(client));
  app.get("/{*path}", (_request, response) => response.sendFile(index));
}
app.use(handleError);
