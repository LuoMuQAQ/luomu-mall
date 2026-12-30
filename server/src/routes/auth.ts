import { Router } from "express";
import { z } from "zod";
import { cookieOptions, readToken, requireUser, sessionCookies } from "../middlewares/auth.ts";
import { AppError, parse, positiveId } from "../middlewares/http.ts";
import { limitAttempts } from "../middlewares/rateLimit.ts";
import { authenticate, endSession, register, sessionMaxAge, updateProfile } from "../services/auth.service.ts";
import type { SessionScope } from "../services/auth.service.ts";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const nonTruncatedPassword = z.string().min(1).refine((value) => Buffer.byteLength(value) <= 72);
const strongPassword = nonTruncatedPassword.refine((value) => value.length >= 8 && /[a-z]/i.test(value) && /[0-9]/.test(value));
const nickname = z.string().trim().min(1).max(80);
const registerBody = z.object({ email, password: strongPassword, nickname });
const loginBody = z.object({ email, password: nonTruncatedPassword });
const profileBody = z.object({
  expectedUserId: positiveId.optional(),
  nickname: nickname.optional(),
  phone: z.string().trim().min(1).max(24).nullable().optional(),
  currentPassword: nonTruncatedPassword.optional(),
  newPassword: strongPassword.optional(),
}).refine((body) => body.nickname !== undefined || body.phone !== undefined || body.newPassword !== undefined)
  .refine((body) => Boolean(body.newPassword) === Boolean(body.currentPassword));

function sessionRouter(scope: SessionScope) {
  const router = Router();
  const { name, path } = sessionCookies[scope];
  router.post("/login", limitAttempts(10, 60_000), async (request, response) => {
    const body = parse(loginBody, request.body);
    const oldToken = request.user ? readToken(request, name) : undefined;
    const { user, token } = await authenticate(scope, body.email, body.password,
      request.ip?.slice(0, 45) ?? null, request.get("User-Agent")?.slice(0, 512) ?? null, oldToken);
    response.cookie(name, token, { ...cookieOptions(request, path), maxAge: sessionMaxAge }).json(user);
  });
  router.post("/logout", async (request, response) => {
    const token = request.user ? readToken(request, name) : undefined;
    if (token) await endSession(token);
    response.clearCookie(name, cookieOptions(request, path)).sendStatus(204);
  });
  router.get("/me", (request, response) => {
    response.json(requireUser(request));
  });
  return router;
}

export const adminAuthRouter = sessionRouter("admin");
export const authRouter = sessionRouter("store");

authRouter.post("/register", limitAttempts(10, 60_000), async (request, response) => {
  const body = parse(registerBody, request.body);
  response.status(201).json(await register(body.email, body.nickname, body.password));
});
authRouter.patch("/profile", async (request, response) => {
  // 先按 Cookie 确认实际用户，再校验打开表单时的预期顾客 ID；写入对象始终是当前会话用户。
  const user = requireUser(request);
  const body = parse(profileBody, request.body);
  if (body.expectedUserId === undefined) {
    throw new AppError(409, "PROFILE_REFRESH_REQUIRED", "登录会话已更新，请刷新页面后重新填写。");
  }
  if (body.expectedUserId !== user.id) {
    throw new AppError(409, "ACCOUNT_CHANGED", "当前登录账号已变化，请刷新后重新填写。");
  }
  const updated = await updateProfile(user.id, body);
  if (body.newPassword) response.clearCookie(sessionCookies.store.name, cookieOptions(request, sessionCookies.store.path));
  response.json(updated);
});
