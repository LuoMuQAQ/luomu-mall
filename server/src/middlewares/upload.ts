import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import type { RequestHandler } from "express";
import multer from "multer";
import { AppError } from "./http.ts";

const imageDirectory = new URL("../../uploads/reviews/", import.meta.url);
const ownerDirectory = new URL(".owners/", imageDirectory);
const publicPrefix = "/uploads/reviews/";
export const reviewImagePath = /^\/uploads\/reviews\/[a-f0-9-]{36}\.(?:jpg|png|webp)$/;

const readImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
}).single("image");

export const receiveImage: RequestHandler = (request, response, next) => {
  readImage(request, response, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return next(new AppError(413, "IMAGE_TOO_LARGE", "图片大小不能超过 5 MB。"));
    }
    if (error) return next(new AppError(400, "INVALID_UPLOAD", "请提交一张有效的图片。"));
    next();
  });
};

function imageExtension(file: Express.Multer.File) {
  const extension = extname(file.originalname).toLowerCase();
  const data = file.buffer;
  if (file.mimetype === "image/jpeg" && [".jpg", ".jpeg"].includes(extension) &&
      data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpg";
  if (file.mimetype === "image/png" && extension === ".png" &&
      data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (file.mimetype === "image/webp" && extension === ".webp" &&
      data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "webp";
  throw new AppError(400, "UNSUPPORTED_IMAGE", "图片必须为 JPEG、PNG 或 WebP 格式。");
}

export async function saveReviewImage(file: Express.Multer.File | undefined, userId: number) {
  if (!file) throw new AppError(400, "IMAGE_REQUIRED", "请选择要上传的图片。");
  const extension = imageExtension(file);
  const name = `${randomUUID()}.${extension}`;
  const ownerFile = new URL(name, ownerDirectory);
  await mkdir(ownerDirectory, { recursive: true });
  await writeFile(ownerFile, String(userId), { flag: "wx" });
  try {
    await writeFile(new URL(name, imageDirectory), file.buffer, { flag: "wx" });
  } catch (error) {
    await rm(ownerFile, { force: true });
    throw error;
  }
  return publicPrefix + name;
}

export const productImagePath = /^\/(?:uploads\/products\/[a-f0-9-]{36}\.(?:jpg|png|webp)|images\/products\/spu-(?:0[1-9]|1[0-6])\.svg)$/;
const productDirectory = new URL("../../uploads/products/", import.meta.url);

export async function saveProductImage(file: Express.Multer.File | undefined) {
  if (!file) throw new AppError(400, "IMAGE_REQUIRED", "请选择要上传的图片。");
  const name = `${randomUUID()}.${imageExtension(file)}`;
  await mkdir(productDirectory, { recursive: true });
  await writeFile(new URL(name, productDirectory), file.buffer, { flag: "wx" });
  return "/uploads/products/" + name;
}

export async function verifyReviewImages(urls: string[], userId: number) {
  for (const path of urls) {
    if (!reviewImagePath.test(path)) throw new AppError(400, "INVALID_IMAGE", "评价图片地址无效。");
    const name = path.slice(publicPrefix.length);
    try {
      const [owner, image] = await Promise.all([
        readFile(new URL(name, ownerDirectory), "utf8"),
        stat(new URL(name, imageDirectory)),
      ]);
      if (owner === String(userId) && image.isFile()) continue;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    throw new AppError(400, "INVALID_IMAGE", "评价图片不存在或不属于当前用户。");
  }
}
