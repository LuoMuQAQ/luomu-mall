import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { hasMysqlCode, pool, rows, withTransaction, write } from "../config/db.ts";
import { readInteger } from "../config/env.ts";
import { AppError } from "../middlewares/http.ts";

export type MemberTier = "BRONZE" | "SILVER" | "GOLD";
export type Role = "CUSTOMER" | "STAFF" | "ADMIN";
export type SessionScope = "store" | "admin";

export function roleMatchesScope(role: Role, scope: SessionScope) {
  return scope === "admin" ? role === "ADMIN" || role === "STAFF" : role === "CUSTOMER";
}

export interface User {
  id: number;
  email: string;
  nickname: string;
  phone: string | null;
  role: Role;
  memberTier: MemberTier;
  totalSpentCents: number;
}

const userFields = "u.id, u.email, u.nickname, u.phone, u.role, u.member_tier AS memberTier, u.total_spent_cents AS totalSpentCents";
const sessionHours = readInteger("SESSION_HOURS", 168, 1, 720);
export const sessionMaxAge = sessionHours * 60 * 60 * 1000;
const dummyHash = bcrypt.hashSync(randomBytes(24).toString("hex"), 10);

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function register(email: string, nickname: string, password: string) {
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const result = await write(pool, "INSERT INTO lm_users (email, nickname, password_hash) VALUES (?, ?, ?)",
      [email, nickname, passwordHash]);
    return { id: result.insertId, email, nickname };
  } catch (error) {
    if (hasMysqlCode(error, "ER_DUP_ENTRY")) throw new AppError(409, "EMAIL_IN_USE", "该邮箱已注册。");
    throw error;
  }
}

export async function authenticate(scope: SessionScope, email: string, password: string, ip: string | null, agent: string | null, oldToken?: string) {
  const [account] = await rows<{ id: number; passwordHash: string }>(pool,
    "SELECT id, password_hash AS passwordHash FROM lm_users WHERE email = ? AND status = 'ACTIVE'", [email]);
  const valid = await bcrypt.compare(password, account?.passwordHash ?? dummyHash);
  if (!account || !valid) throw new AppError(401, "INVALID_CREDENTIALS", "邮箱或密码错误。");

  const token = randomBytes(32).toString("hex");
  const user = await withTransaction(async (db) => {
    const [current] = await rows<User & { passwordHash: string }>(db,
      `SELECT ${userFields}, u.password_hash AS passwordHash FROM lm_users u
       WHERE u.id = ? AND u.status = 'ACTIVE' FOR UPDATE`, [account.id]);
    if (!current || current.passwordHash !== account.passwordHash) {
      throw new AppError(401, "INVALID_CREDENTIALS", "邮箱或密码错误。");
    }
    // 先用锁定后的角色核对入口，登录失败时保留两端原有会话。
    if (!roleMatchesScope(current.role, scope)) {
      throw new AppError(403, "WRONG_LOGIN_PORTAL", scope === "admin"
        ? "请使用管理员或员工账号登录后台。"
        : "请使用顾客账号登录商城。管理员和员工请从管理后台登录。");
    }
    if (oldToken) await write(db, "DELETE FROM lm_user_sessions WHERE token_hash = ?", [hashToken(oldToken)]);
    await write(db, "DELETE FROM lm_user_sessions WHERE user_id = ? AND expires_at <= NOW()", [current.id]);
    await write(db, "INSERT INTO lm_user_sessions (user_id, token_hash, ip_address, user_agent, expires_at) " +
      "VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))", [current.id, hashToken(token), ip, agent, sessionHours]);
    await write(db, "UPDATE lm_users SET last_login_at = NOW() WHERE id = ?", [current.id]);
    const { passwordHash: _passwordHash, ...safeUser } = current;
    return safeUser;
  });
  return { user, token };
}

export async function findSession(token: string) {
  const [user] = await rows<User>(pool, `SELECT ${userFields} FROM lm_users u
    JOIN lm_user_sessions s ON s.user_id = u.id
    WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.status = 'ACTIVE'`, [hashToken(token)]);
  return user;
}

export async function endSession(token: string) {
  await write(pool, "DELETE FROM lm_user_sessions WHERE token_hash = ?", [hashToken(token)]);
}

export async function updateProfile(id: number, changes: { nickname?: string; phone?: string | null; currentPassword?: string; newPassword?: string }) {
  const newHash = changes.newPassword ? await bcrypt.hash(changes.newPassword, 10) : undefined;
  await withTransaction(async (db) => {
    const [account] = await rows<{ passwordHash: string }>(db,
      "SELECT password_hash AS passwordHash FROM lm_users WHERE id = ? AND status = 'ACTIVE' FOR UPDATE", [id]);
    if (!account) throw new AppError(401, "AUTH_REQUIRED", "请先登录。");
    if (newHash && !await bcrypt.compare(changes.currentPassword!, account.passwordHash)) {
      throw new AppError(401, "INVALID_CREDENTIALS", "当前密码错误。");
    }
    await write(db, `UPDATE lm_users SET nickname = COALESCE(?, nickname),
      phone = IF(?, ?, phone), password_hash = COALESCE(?, password_hash) WHERE id = ?`,
    [changes.nickname ?? null, changes.phone !== undefined, changes.phone ?? null, newHash ?? null, id]);
    if (newHash) await write(db, "DELETE FROM lm_user_sessions WHERE user_id = ?", [id]);
  });
  const [user] = await rows<User>(pool, `SELECT ${userFields} FROM lm_users u WHERE u.id = ?`, [id]);
  return user;
}
