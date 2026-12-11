import type { ErrorRequestHandler, RequestHandler } from "express";
import { z } from "zod";

export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function parse<Schema extends z.ZodType>(schema: Schema, value: unknown): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".") || "请求"))];
    throw new AppError(400, "INVALID_INPUT", `请检查参数：${fields.join("、")}`);
  }
  return result.data;
}

export const idParam = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().positive());
export const positiveId = z.int().positive();
// 订单号在校验后统一规范为大写，后续请求、数据库查询与身份比较都使用同一规范值。
export const orderNumber = z
  .string()
  .trim()
  .regex(/^LM[A-Z0-9-]{1,38}$/i)
  .transform((value) => value.toUpperCase());
export const pageQuery = z.object({
  page: idParam.default(1).refine((value) => value <= 1_000_000),
  pageSize: idParam.default(20).refine((value) => value <= 100),
});

export function pageResult<T>(items: T[], total: number, page: number, pageSize: number) {
  return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
}

export const requireSameOrigin: RequestHandler = (request, _response, next) => {
  const origin = request.get("Origin");
  const writeMethod = ["POST", "PATCH", "PUT", "DELETE"].includes(request.method);
  const expected = process.env.APP_ORIGIN ?? `${request.protocol}://${request.get("Host")}`;
  if (writeMethod && origin && origin !== expected) {
    throw new AppError(403, "ORIGIN_DENIED", "请求来源不受信任。");
  }
  next();
};

export const handleError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) return next(error);
  if (error instanceof AppError) {
    response.status(error.status).json({ code: error.code, error: error.message });
    return;
  }
  if (error instanceof Error && "type" in error) {
    if (error.type === "entity.parse.failed") {
      response.status(400).json({ code: "INVALID_JSON", error: "请求正文不是有效的 JSON。" });
      return;
    }
    if (error.type === "entity.too.large") {
      response.status(413).json({ code: "BODY_TOO_LARGE", error: "请求正文过大。" });
      return;
    }
  }
  console.error("请求处理失败", error instanceof Error ? error.name : "UnknownError",
    error instanceof Error && "code" in error ? error.code : "");
  response.status(500).json({ code: "INTERNAL_ERROR", error: "服务暂时无法处理请求。" });
};
