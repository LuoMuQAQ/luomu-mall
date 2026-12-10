import { createPool } from "mysql2/promise";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getDatabaseOptions } from "./env.ts";

export const pool = createPool(getDatabaseOptions(process.env.NODE_ENV === "test"));
pool.on("connection", (connection) => {
  connection.query("SET time_zone = '+00:00'");
});

type Database = typeof pool | PoolConnection;
export type SqlValue = string | number | boolean | null | Date;

export async function rows<T>(db: Database, sql: string, params: SqlValue[] = []): Promise<T[]> {
  const [result] = await db.execute<(T & RowDataPacket)[]>(sql, params);
  return result;
}

export async function write(db: Database, sql: string, params: SqlValue[] = []) {
  const [result] = await db.execute<ResultSetHeader>(sql, params);
  return result;
}

export async function withTransaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      if (!hasMysqlCode(error, "ER_LOCK_DEADLOCK") || attempt >= 3) throw error;
    } finally {
      connection.release();
    }
  }
}

export function hasMysqlCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}
