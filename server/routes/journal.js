import { Router } from "express";
import { requireUser } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();

const entryOut = (e) => ({
  id: String(e._id),
  date: e.date,
  content: e.content || "",
  problems_solved: Number(e.problems_solved || 0),
  mood: Number(e.mood || 3),
  hours: Number(e.hours || 0),
  updated_at: e.updated_at || new Date(),
});

router.get("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const docs = await db.collection("journal_entries").find({ user_id: req.userId }).sort({ date: -1 }).toArray();
    res.json(docs.map(entryOut));
  } catch (err) {
    next(err);
  }
});

router.put("/:date", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const date = req.params.date;
    const b = req.body || {};
    const doc = {
      content: String(b.content || ""),
      problems_solved: Number(b.problems_solved || 0),
      mood: Number(b.mood || 3),
      hours: Number(b.hours || 0),
      updated_at: new Date(),
    };
    const updated = await db.collection("journal_entries").findOneAndUpdate(
      { user_id: req.userId, date },
      { $set: doc, $setOnInsert: { user_id: req.userId, date } },
      { upsert: true, returnDocument: "after" }
    );
    res.json(entryOut(updated));
  } catch (err) {
    next(err);
  }
});

router.delete("/:date", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const r = await db.collection("journal_entries").deleteOne({ user_id: req.userId, date: req.params.date });
    if (r.deletedCount === 0) return res.status(404).json({ detail: "Entry not found" });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
