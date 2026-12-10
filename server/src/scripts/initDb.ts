import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import bcrypt from "bcryptjs";
import { createConnection } from "mysql2/promise";
import type { Connection, RowDataPacket } from "mysql2/promise";
import { getDatabaseOptions } from "../config/env.ts";

const databaseDirectory = new URL("../../../database/", import.meta.url);
const demoAdminEmail = "admin@luomu.demo";

async function seedDemoData(connection: Connection) {
  const [accounts] = await connection.execute<RowDataPacket[]>(
    "SELECT id FROM lm_users WHERE email = ?",
    [demoAdminEmail],
  );

  // 演示数据在同一事务内写入。重复初始化时保留已有账号、订单及库存。
  if (accounts.length > 0) return false;

  const [seedSql, buyerHash, adminHash, historicalHash] = await Promise.all([
    readFile(new URL("seed.sql", databaseDirectory), "utf8"),
    bcrypt.hash("LuoMu@Buyer2026", 10),
    bcrypt.hash("LuoMu@Admin2026", 10),
    bcrypt.hash(randomBytes(32).toString("hex"), 10),
  ]);

  await connection.execute(
    "SET @demo_buyer_email = ?, @demo_admin_email = ?, @demo_buyer_hash = ?, @demo_admin_hash = ?, @demo_historical_hash = ?",
    ["buyer@luomu.demo", demoAdminEmail, buyerHash, adminHash, historicalHash],
  );

  await connection.beginTransaction();
  try {
    await connection.query(seedSql);
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      test: { type: "boolean" },
      "schema-only": { type: "boolean" },
    },
  });

  const schemaOnly = values["schema-only"] || process.env.NODE_ENV === "production";
  const options = getDatabaseOptions(values.test);
  const schemaSql = await readFile(new URL("schema.sql", databaseDirectory), "utf8");

  // 仅初始化连接可以执行受版本控制的多语句 SQL，应用连接池保持默认配置。
  const connection = await createConnection({ ...options, multipleStatements: true });
  try {
    const lockName = `luomu:init:${createHash("sha256").update(options.database).digest("base64url")}`;
    const [locks] = await connection.execute<RowDataPacket[]>("SELECT GET_LOCK(?, 30) AS acquired", [lockName]);
    if (locks[0]?.acquired !== 1) throw new Error("未能取得数据库初始化锁。");

    // MySQL 建表会隐式提交。使用 IF NOT EXISTS，允许从中途失败后继续。
    await connection.query(schemaSql);
    console.log(`[${options.database}] 表结构就绪。`);

    if (!schemaOnly) {
      const seeded = await seedDemoData(connection);
      console.log(seeded ? "已导入演示数据。" : "演示数据已存在，保留现有记录。");
    }
  } finally {
    await connection.end(); // 关闭会话时释放初始化锁。
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "数据库初始化失败。");
  process.exitCode = 1;
});
