/**
 * 登录限流独立集成测试：使用全新应用实例与隔离测试库，
 * 不依赖 integration.test.mjs 累积的成功登录额度，可单独或整套运行。
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";

process.env.NODE_ENV = "test";
process.env.MAIL_MODE = "mock";
const { app } = await import("../src/app.ts");
const { pool, rows } = await import("../src/config/db.ts");

let server;
let base;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}/api`;
  const [database] = await rows(pool, "SELECT DATABASE() AS name");
  assert.equal(
    database.name,
    process.env.DB_TEST_NAME ?? "luomu_mall_test",
    "限流集成测试必须连接独立测试库",
  );
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function attempt(path, email) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "WrongPassword2026" }),
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  return {
    status: response.status,
    body,
    retryAfter: response.headers.get("retry-after"),
  };
}

test("登录限流：商城与后台各前 10 次 401、第 11 次 429 且带 Retry-After，窗口到期恢复", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const storeEmail = `rate-limit-store-${Date.now()}@example.test`;
    const adminEmail = `rate-limit-admin-${Date.now()}@example.test`;

    // 商城：同一来源前 10 次逐次断言 401（错误凭据也计数），第 11 次才是 429。
    for (let index = 1; index <= 10; index++) {
      const result = await attempt("/auth/login", storeEmail);
      assert.equal(result.status, 401, `商城第 ${index} 次应为 401，实际 ${result.status}`);
      assert.equal(result.body?.code, "INVALID_CREDENTIALS");
    }
    const limitedStore = await attempt("/auth/login", storeEmail);
    assert.equal(limitedStore.status, 429);
    assert.equal(limitedStore.body?.code, "RATE_LIMITED");
    const storeRetryAfter = Number(limitedStore.retryAfter);
    assert.ok(
      /^\d+$/.test(limitedStore.retryAfter ?? "") && Number.isInteger(storeRetryAfter) && storeRetryAfter >= 1 && storeRetryAfter <= 60,
      `Retry-After 应为 1–60 秒的有效整数，实际 ${limitedStore.retryAfter}`,
    );

    // 商城额度耗尽时，后台入口额度独立，前 10 次仍是 401。
    for (let index = 1; index <= 10; index++) {
      const result = await attempt("/admin/auth/login", adminEmail);
      assert.equal(result.status, 401, `后台第 ${index} 次应为 401，实际 ${result.status}`);
      assert.equal(result.body?.code, "INVALID_CREDENTIALS");
    }
    const limitedAdmin = await attempt("/admin/auth/login", adminEmail);
    assert.equal(limitedAdmin.status, 429);
    assert.equal(limitedAdmin.body?.code, "RATE_LIMITED");
    const adminRetryAfter = Number(limitedAdmin.retryAfter);
    assert.ok(
      /^\d+$/.test(limitedAdmin.retryAfter ?? "") && Number.isInteger(adminRetryAfter) && adminRetryAfter >= 1 && adminRetryAfter <= 60,
      `后台 Retry-After 应为有效秒数，实际 ${limitedAdmin.retryAfter}`,
    );

    // 两边各自满额，互不覆盖：后台耗尽后商城仍按自己的窗口返回 429。
    const stillLimitedStore = await attempt("/auth/login", storeEmail);
    assert.equal(stillLimitedStore.status, 429);
    assert.equal(stillLimitedStore.body?.code, "RATE_LIMITED");
    const stillLimitedAdmin = await attempt("/admin/auth/login", adminEmail);
    assert.equal(stillLimitedAdmin.status, 429);

    // 用可控时间推进一个完整窗口（60 秒）后，两边均可恢复为正常 401。
    t.mock.timers.tick(60_001);
    const recoveredStore = await attempt("/auth/login", storeEmail);
    assert.equal(recoveredStore.status, 401, "窗口到期后商城应恢复为 401");
    assert.equal(recoveredStore.body?.code, "INVALID_CREDENTIALS");
    const recoveredAdmin = await attempt("/admin/auth/login", adminEmail);
    assert.equal(recoveredAdmin.status, 401, "窗口到期后后台应恢复为 401");
    assert.equal(recoveredAdmin.body?.code, "INVALID_CREDENTIALS");
  } finally {
    t.mock.timers.reset();
  }
});
