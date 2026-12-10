import type { RequestHandler } from "express";
import { AppError } from "./http.ts";

export function limitAttempts(limit: number, windowMs: number): RequestHandler {
  const byIp = new Map<string, number[]>();
  let sweepAt = 0;

  return (request, response, next) => {
    const now = Date.now();
    if (now >= sweepAt) {
      for (const [ip, times] of byIp) {
        if (times.at(-1)! <= now - windowMs) byIp.delete(ip);
      }
      sweepAt = now + windowMs;
    }

    const key = request.ip ?? request.socket.remoteAddress ?? "unknown";
    const valid = (byIp.get(key) ?? []).filter((time) => time > now - windowMs);
    if (valid.length >= limit) {
      response.set("Retry-After", String(Math.ceil((valid[0] + windowMs - now) / 1000)));
      throw new AppError(429, "RATE_LIMITED", "操作过于频繁，请稍后再试。");
    }
    valid.push(now);
    byIp.set(key, valid);
    next();
  };
}
