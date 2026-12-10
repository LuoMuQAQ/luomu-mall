import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import { requireAuth, requireUser } from "../middlewares/auth.ts";
import { idParam, orderNumber, pageQuery, parse } from "../middlewares/http.ts";
import { limitAttempts } from "../middlewares/rateLimit.ts";
import { receiveReviewImage, reviewImagePath, saveReviewImage, verifyReviewImages } from "../middlewares/upload.ts";
import { listReviews, submitReview } from "../services/review.service.ts";

const reviewBody = z.object({
  rating: z.int().min(1).max(5),
  content: z.string().trim().min(1).max(2000),
  isAnonymous: z.boolean().default(false),
  images: z.array(z.string().regex(reviewImagePath)).max(5).default([])
    .refine((paths) => new Set(paths).size === paths.length),
});

export const writeReview: RequestHandler = async (request, response) => {
  const body = parse(reviewBody, request.body);
  const orderNo = parse(orderNumber, request.params.orderNo);
  const itemId = parse(idParam, request.params.itemId);
  const { id: userId } = requireUser(request);
  await verifyReviewImages(body.images, userId);
  response.status(201).json(await submitReview(userId, orderNo, itemId, body));
};

export const reviewsRouter = Router();
reviewsRouter.use(requireAuth);
reviewsRouter.post("/upload", limitAttempts(20, 60_000), receiveReviewImage, async (request, response) => {
  response.status(201).json({ url: await saveReviewImage(request.file, requireUser(request).id) });
});
reviewsRouter.post("/orders/:orderNo/items/:itemId/review", writeReview);
reviewsRouter.get("/mine", async (request, response) => {
  const { page, pageSize } = parse(pageQuery, request.query);
  response.json(await listReviews(page, pageSize, requireUser(request).id));
});
