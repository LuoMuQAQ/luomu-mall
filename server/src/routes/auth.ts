import { Router } from "express";
import { z } from "zod";
import { cookieOptions, readToken, requireUser, sessionCookie } from "../middlewares/auth.ts";
import { parse } from "../middlewares/http.ts";
import { limitAttempts } from "../middlewares/rateLimit.ts";
import { authenticate, endSession, register, sessionMaxAge, updateProfile } from "../services/auth.service.ts";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const nonTruncatedPassword = z.string().min(1).refine((value) => Buffer.byteLength(value) <= 72);
const strongPassword = nonTruncatedPassword.refine((value) => value.length >= 8 && /[a-z]/i.test(value) && /[0-9]/.test(value));
const nickname = z.string().trim().min(1).max(80);
const registerBody = z.object({ email, password: strongPassword, nickname });
const loginBody = z.object({ email, password: nonTruncatedPassword });
const profileBody = z.object({
  nickname: nickname.optional(),
  phone: z.string().trim().min(1).max(24).nullable().optional(),
  currentPassword: nonTruncatedPassword.optional(),
  newPassword: strongPassword.optional(),
}).refine((body) => body.nickname !== undefined || body.phone !== undefined || body.newPassword !== undefined)
  .refine((body) => Boolean(body.newPassword) === Boolean(body.currentPassword));

export const authRouter = Router();

authRouter.post("/register", limitAttempts(10, 60_000), async (request, response) => {
  const body = parse(registerBody, request.body);
  response.status(201).json(await register(body.email, body.nickname, body.password));
});
authRouter.post("/login", limitAttempts(10, 60_000), async (request, response) => {
  const body = parse(loginBody, request.body);
  const { user, token } = await authenticate(body.email, body.password, request.ip?.slice(0, 45) ?? null,
    request.get("User-Agent")?.slice(0, 512) ?? null, readToken(request, sessionCookie));
  response.cookie(sessionCookie, token, { ...cookieOptions(request), maxAge: sessionMaxAge }).json(user);
});
authRouter.post("/logout", async (request, response) => {
  const token = readToken(request, sessionCookie);
  if (token) await endSession(token);
  response.clearCookie(sessionCookie, cookieOptions(request)).sendStatus(204);
});
authRouter.get("/me", (request, response) => {
  response.json(requireUser(request));
});
authRouter.patch("/profile", async (request, response) => {
  const user = requireUser(request);
  const body = parse(profileBody, request.body);
  const updated = await updateProfile(user.id, body);
  if (body.newPassword) response.clearCookie(sessionCookie, cookieOptions(request));
  response.json(updated);
});
