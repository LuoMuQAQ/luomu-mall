import { createPool } from "mysql2/promise";
import { getDatabaseOptions } from "./env.ts";

export const pool = createPool(getDatabaseOptions());
