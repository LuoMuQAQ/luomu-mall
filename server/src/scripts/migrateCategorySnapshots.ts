import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createConnection } from "mysql2/promise";
import type { Connection, RowDataPacket } from "mysql2/promise";
import { getDatabaseOptions } from "../config/env.ts";

const databaseDirectory = new URL("../../../database/", import.meta.url);
const tableName = "lm_order_item_category_snapshots";

async function collectStats(connection: Connection, database: string) {
  const [tableRows] = await connection.execute<RowDataPacket[]>(
    "SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = ? AND table_name = ?",
    [database, tableName],
  );
  const hasTable = Number(tableRows[0]?.total ?? 0) > 0;
  const [orderRows] = await connection.execute<RowDataPacket[]>(
    `SELECT COUNT(*) AS paidOrders, COALESCE(SUM(payable_amount_cents), 0) AS paidGmvCents
     FROM lm_orders WHERE status IN ('PAID', 'SHIPPED', 'COMPLETED') AND paid_at IS NOT NULL`,
  );
  const [itemRows] = await connection.execute<RowDataPacket[]>(
    `SELECT COUNT(*) AS paidItems FROM lm_order_items i JOIN lm_orders o ON o.id = i.order_id
     WHERE o.status IN ('PAID', 'SHIPPED', 'COMPLETED') AND o.paid_at IS NOT NULL`,
  );
  let snapshotCount = 0;
  let paymentCount = 0;
  let estimatedCount = 0;
  let unclassifiedCount = 0;
  let missingSnapshotItems = Number(itemRows[0]?.paidItems ?? 0);
  if (hasTable) {
    const [snapshotStats] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total,
         COALESCE(SUM(category_source = 'PAYMENT'), 0) AS paymentCount,
         COALESCE(SUM(category_source = 'MIGRATION_ESTIMATE'), 0) AS estimatedCount,
         COALESCE(SUM(category_source = 'MIGRATION_UNCATEGORIZED'), 0) AS unclassifiedCount
       FROM ${tableName}`,
    );
    snapshotCount = Number(snapshotStats[0]?.total ?? 0);
    paymentCount = Number(snapshotStats[0]?.paymentCount ?? 0);
    estimatedCount = Number(snapshotStats[0]?.estimatedCount ?? 0);
    unclassifiedCount = Number(snapshotStats[0]?.unclassifiedCount ?? 0);
    const [missingRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM lm_order_items i JOIN lm_orders o ON o.id = i.order_id
       LEFT JOIN ${tableName} s ON s.order_item_id = i.id
       WHERE o.status IN ('PAID', 'SHIPPED', 'COMPLETED') AND o.paid_at IS NOT NULL
         AND s.id IS NULL`,
    );
    missingSnapshotItems = Number(missingRows[0]?.total ?? 0);
  }
  return {
    paidOrders: Number(orderRows[0]?.paidOrders ?? 0),
    paidGmvCents: Number(orderRows[0]?.paidGmvCents ?? 0),
    paidItems: Number(itemRows[0]?.paidItems ?? 0),
    snapshotCount,
    paymentCount,
    estimatedCount,
    unclassifiedCount,
    missingSnapshotItems,
  };
}

async function main() {
  const { values } = parseArgs({ options: { json: { type: "boolean" } } });
  const options = getDatabaseOptions(false);
  const database = options.database;
  const migrationSql = await readFile(new URL("migrations/2026-12-30_order_item_category_snapshots.sql", databaseDirectory), "utf8");
  const connection = await createConnection({ ...options, multipleStatements: true });
  try {
    const lockName = `luomu:snapmig:${createHash("sha256").update(database).digest("base64url").slice(0, 32)}`;
    const [locks] = await connection.execute<RowDataPacket[]>("SELECT GET_LOCK(?, 30) AS acquired", [lockName]);
    if (locks[0]?.acquired !== 1) throw new Error("未能取得分类快照迁移锁。");
    try {
      const before = await collectStats(connection, database);
      await connection.query(migrationSql);
      const after = await collectStats(connection, database);
      const result = {
        database,
        before,
        after,
        insertedSnapshots: after.snapshotCount - before.snapshotCount,
        insertedEstimated: after.estimatedCount - before.estimatedCount,
        insertedUnclassified: after.unclassifiedCount - before.unclassifiedCount,
      };
      if (values.json) {
        console.log(JSON.stringify(result));
      } else {
        console.log(`[${database}] 迁移前：已付款订单 ${before.paidOrders} 笔，实付 ${before.paidGmvCents} 分，快照 ${before.snapshotCount} 条，缺快照明细 ${before.missingSnapshotItems} 条。`);
        console.log(`[${database}] 迁移后：已付款订单 ${after.paidOrders} 笔，实付 ${after.paidGmvCents} 分，快照 ${after.snapshotCount} 条（付款时 ${after.paymentCount}、迁移估算 ${after.estimatedCount}、迁移未归类 ${after.unclassifiedCount}），缺快照明细 ${after.missingSnapshotItems} 条；本次新增 ${result.insertedSnapshots} 条。`);
      }
    } finally {
      await connection.execute("DO RELEASE_LOCK(?)", [lockName]);
    }
  } finally {
    await connection.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "分类快照迁移失败。");
  process.exitCode = 1;
});
