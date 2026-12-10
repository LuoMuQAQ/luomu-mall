import { Router } from "express";
import { z } from "zod";
import { pool, rows, withTransaction, write } from "../config/db.ts";
import { requireAuth, requireUser } from "../middlewares/auth.ts";
import { AppError, idParam, parse } from "../middlewares/http.ts";
import { lockBuyer } from "../services/commerce.ts";

const addressFields = z.object({
  recipientName: z.string().trim().min(1).max(80),
  phone: z.string().trim().min(5).max(24),
  province: z.string().trim().min(1).max(60),
  city: z.string().trim().min(1).max(60),
  district: z.string().trim().min(1).max(60),
  detail: z.string().trim().min(1).max(255),
});
const addressBody = addressFields.extend({ isDefault: z.boolean().default(false) });
const addressChanges = addressFields.partial().extend({ isDefault: z.literal(true).optional() })
  .refine((body) => Object.keys(body).length > 0);
const addressSelect = "id, recipient_name AS recipientName, phone, province, city, district, detail, is_default AS isDefault";

type Address = z.output<typeof addressFields> & { id: number; isDefault: number };

function missingAddress() {
  return new AppError(404, "ADDRESS_NOT_FOUND", "收货地址不存在。");
}

export const addressesRouter = Router();
addressesRouter.use(requireAuth);

addressesRouter.get("/", async (request, response) => {
  response.json(await rows<Address>(pool, `SELECT ${addressSelect} FROM lm_addresses
    WHERE user_id = ? ORDER BY is_default DESC, id`, [requireUser(request).id]));
});
addressesRouter.post("/", async (request, response) => {
  const { id: userId } = requireUser(request);
  const body = parse(addressBody, request.body);
  const saved = await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    const [existing] = await rows<{ id: number }>(db, "SELECT id FROM lm_addresses WHERE user_id = ? AND is_default", [userId]);
    const makeDefault = body.isDefault || !existing;
    if (makeDefault && existing) await write(db, "UPDATE lm_addresses SET is_default = FALSE WHERE user_id = ?", [userId]);
    const result = await write(db, `INSERT INTO lm_addresses
      (user_id, recipient_name, phone, province, city, district, detail, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, body.recipientName, body.phone, body.province, body.city, body.district, body.detail, makeDefault]);
    return { ...body, id: result.insertId, isDefault: Number(makeDefault) };
  });
  response.status(201).json(saved);
});

addressesRouter.patch("/:id", async (request, response) => {
  const { id: userId } = requireUser(request);
  const id = parse(idParam, request.params.id);
  const body = parse(addressChanges, request.body);
  const updated = await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    const [before] = await rows<Address>(db, `SELECT ${addressSelect} FROM lm_addresses WHERE id = ? AND user_id = ?`, [id, userId]);
    if (!before) throw missingAddress();
    const { isDefault: _requestedDefault, ...fields } = body;
    const after = { ...before, ...fields, isDefault: Number(body.isDefault || before.isDefault) };
    if (body.isDefault) await write(db, "UPDATE lm_addresses SET is_default = FALSE WHERE user_id = ? AND id <> ?", [userId, id]);
    await write(db, `UPDATE lm_addresses SET recipient_name = ?, phone = ?, province = ?, city = ?,
      district = ?, detail = ?, is_default = ? WHERE id = ? AND user_id = ?`,
    [after.recipientName, after.phone, after.province, after.city, after.district, after.detail, after.isDefault, id, userId]);
    return after;
  });
  response.json(updated);
});

addressesRouter.delete("/:id", async (request, response) => {
  const { id: userId } = requireUser(request);
  const id = parse(idParam, request.params.id);
  await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    const [before] = await rows<{ isDefault: number }>(db,
      "SELECT is_default AS isDefault FROM lm_addresses WHERE id = ? AND user_id = ?", [id, userId]);
    if (!before) throw missingAddress();
    await write(db, "DELETE FROM lm_addresses WHERE id = ? AND user_id = ?", [id, userId]);
    if (before.isDefault) await write(db,
      "UPDATE lm_addresses SET is_default = TRUE WHERE user_id = ? ORDER BY id LIMIT 1", [userId]);
  });
  response.sendStatus(204);
});

addressesRouter.post("/:id/default", async (request, response) => {
  const { id: userId } = requireUser(request);
  const id = parse(idParam, request.params.id);
  await withTransaction(async (db) => {
    await lockBuyer(db, userId);
    const [target] = await rows<{ id: number }>(db, "SELECT id FROM lm_addresses WHERE id = ? AND user_id = ?", [id, userId]);
    if (!target) throw missingAddress();
    await write(db, "UPDATE lm_addresses SET is_default = (id = ?) WHERE user_id = ?", [id, userId]);
  });
  response.sendStatus(204);
});
