import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = fileURLToPath(new URL("../../../", import.meta.url));
const envFile = resolve(workspaceRoot, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function readPort(name: string, fallback: number): number {
  return readInteger(name, fallback, 1, 65_535);
}

export function getDatabaseOptions(test = false) {
  const password = process.env.DB_PASSWORD;
  if (!password) throw new Error("请在 .env 或环境变量中配置 DB_PASSWORD。");

  const database = process.env.DB_NAME ?? "luomu_mall";
  const testDatabase = process.env.DB_TEST_NAME ?? "luomu_mall_test";
  const serverPublicKeyPath = process.env.DB_SERVER_PUBLIC_KEY;
  if (test && testDatabase === database) {
    throw new Error("DB_TEST_NAME 必须与 DB_NAME 不同。");
  }

  return {
    host: process.env.DB_HOST ?? "127.0.0.1",
    port: readPort("DB_PORT", 3306),
    user: process.env.DB_USER ?? "luomu_app",
    password,
    database: test ? testDatabase : database,
    serverPublicKey: serverPublicKeyPath
      ? readFileSync(resolve(workspaceRoot, serverPublicKeyPath))
      : undefined,
    charset: "utf8mb4_0900_ai_ci",
    timezone: "Z",
    connectTimeout: 5_000,
  };
}

export function getHttpOptions() {
  return { host: process.env.HOST ?? "127.0.0.1", port: readPort("PORT", 3000) };
}

export function readInteger(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} 必须是 ${min} 到 ${max} 之间的整数。`);
  }
  return value;
}
