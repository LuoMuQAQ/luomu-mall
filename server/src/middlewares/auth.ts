import type { Request, RequestHandler } from "express";
import { findSession, roleMatchesScope } from "../services/auth.service.ts";
import type { SessionScope, User } from "../services/auth.service.ts";
import { AppError } from "./http.ts";

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export const sessionCookies = {
  store: { name: "lm_session", path: "/" },
  admin: { name: "lm_admin_session", path: "/api/admin" },
} as const;

export function readToken(request: Request, name: string) {
  const prefix = name + "=";
  const value = request.get("Cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

export function cookieOptions(request: Request, path = "/") {
  return { secure: request.secure, httpOnly: true, sameSite: "lax" as const, path };
}

export function optionalAuth(scope: SessionScope): RequestHandler {
  return async (request, _response, next) => {
    const token = readToken(request, sessionCookies[scope].name);
    const user = token && await findSession(token);
    request.user = user && roleMatchesScope(user.role, scope) ? user : undefined;
    next();
  };
}

export function requireUser(request: Request) {
  if (!request.user) throw new AppError(401, "AUTH_REQUIRED", "请先登录。");
  return request.user;
}

export const requireAuth: RequestHandler = (request, _response, next) => {
  requireUser(request);
  next();
};

export const requireAdmin: RequestHandler = (request, _response, next) => {
  if (requireUser(request).role === "CUSTOMER") {
    throw new AppError(403, "FORBIDDEN", "此操作需要管理权限。");
  }
  next();
};
