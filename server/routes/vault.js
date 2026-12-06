import { Router } from "express";
import { ObjectId } from "mongodb";
import { requireUser } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();

const rowOut = (r) => ({
  id: String(r._id),
  title: r.title || "",
  remark: r.remark || "",
  identity: r.identity || "",
  cipher: r.cipher || "",
  created_at: r.created_at || new Date(),
});

router.get("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const docs = await db.collection("vault_rows").find({ user_id: req.userId }).toArray();
    res.json(docs.map(rowOut));
  } catch (err) {
    next(err);
  }
});

router.post("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const b = req.body || {};
    const doc = {
      user_id: req.userId,
      title: String(b.title || ""),
      remark: String(b.remark || ""),
      identity: String(b.identity || ""),
      cipher: String(b.cipher || ""),
      cipher_v2: null,
      created_at: new Date(),
    };
    const r = await db.collection("vault_rows").insertOne(doc);
    res.status(201).json(rowOut({ ...doc, _id: r.insertedId }));
  } catch (err) {
    next(err);
  }
});

router.patch("/:rowId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.rowId)) return res.status(400).json({ detail: "Invalid row ID" });
    const db = getDb();
    const b = req.body || {};
    const upd = {};
    for (const k of ["title", "remark", "identity", "cipher"]) {
      if (b[k] !== undefined) upd[k] = String(b[k]);
    }
    const updated = await db
      .collection("vault_rows")
      .findOneAndUpdate({ _id: new ObjectId(req.params.rowId), user_id: req.userId }, { $set: upd }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Row not found" });
    res.json(rowOut(updated));
  } catch (err) {
    next(err);
  }
});

router.delete("/:rowId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.rowId)) return res.status(400).json({ detail: "Invalid row ID" });
    const db = getDb();
    const r = await db.collection("vault_rows").deleteOne({ _id: new ObjectId(req.params.rowId), user_id: req.userId });
    if (r.deletedCount === 0) return res.status(404).json({ detail: "Row not found" });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.post("/rekey", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const idMap = new Map(items.filter((i) => ObjectId.isValid(String(i.id))).map((i) => [String(i.id), String(i.new_cipher)]));
    const oids = [...idMap.keys()].map((id) => new ObjectId(id));
    const rows = await db.collection("vault_rows").find({ _id: { $in: oids }, user_id: req.userId }).toArray();
    if (rows.length !== idMap.size) return res.status(400).json({ detail: "Some vault rows not found" });

    for (const row of rows) {
      await db.collection("vault_rows").updateOne({ _id: row._id }, { $set: { cipher_v2: idMap.get(String(row._id)) } });
    }
    for (const row of rows) {
      await db.collection("vault_rows").updateOne({ _id: row._id }, { $set: { cipher: idMap.get(String(row._id)), cipher_v2: null } });
    }
    const updated = await db.collection("vault_rows").find({ _id: { $in: oids }, user_id: req.userId }).toArray();
    res.json(updated.map(rowOut));
  } catch (err) {
    next(err);
  }
});

export default router;
