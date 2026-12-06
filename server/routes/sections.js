import { Router } from "express";
import { ObjectId } from "mongodb";
import { requireUser } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();

router.get("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const cats = await db.collection("categories").find({ user_id: req.userId }).toArray();
    res.json(cats.map((c) => ({ id: String(c._id), name: c.name, created_at: c.created_at || new Date() })));
  } catch (err) {
    next(err);
  }
});

router.post("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ detail: "Name is required" });
    const existing = await db.collection("categories").findOne({ user_id: req.userId, name });
    if (existing) return res.status(400).json({ detail: "Section already exists" });
    const doc = { user_id: req.userId, name, created_at: new Date() };
    const r = await db.collection("categories").insertOne(doc);
    res.status(201).json({ id: String(r.insertedId), name, created_at: doc.created_at });
  } catch (err) {
    next(err);
  }
});

router.patch("/:categoryId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.categoryId)) return res.status(400).json({ detail: "Invalid ID" });
    const db = getDb();
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ detail: "Name is required" });
    const existing = await db.collection("categories").findOne({ user_id: req.userId, name });
    if (existing && String(existing._id) !== req.params.categoryId) {
      return res.status(400).json({ detail: "Section name already in use" });
    }
    const oldCat = await db.collection("categories").findOne({ _id: new ObjectId(req.params.categoryId), user_id: req.userId });
    if (!oldCat) return res.status(404).json({ detail: "Section not found" });

    const updated = await db
      .collection("categories")
      .findOneAndUpdate({ _id: new ObjectId(req.params.categoryId), user_id: req.userId }, { $set: { name } }, { returnDocument: "after" });

    // Also update problems referencing the old section name
    if (oldCat.name !== name) {
      await db.collection("problems").updateMany(
        { user_id: req.userId, $or: [{ category: oldCat.name }, { section: oldCat.name }] },
        { $set: { category: name, section: name } }
      );
    }

    res.json({ id: String(updated._id), name: updated.name, created_at: updated.created_at });
  } catch (err) {
    next(err);
  }
});

router.delete("/:categoryId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.categoryId)) return res.status(400).json({ detail: "Invalid ID" });
    const db = getDb();
    const cat = await db.collection("categories").findOne({ _id: new ObjectId(req.params.categoryId), user_id: req.userId });
    if (!cat) return res.status(404).json({ detail: "Section not found" });
    await db.collection("subtopics").deleteMany({ category_id: req.params.categoryId });
    await db.collection("categories").deleteOne({ _id: cat._id });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.get("/:categoryId/subtopics", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const subs = await db
      .collection("subtopics")
      .find({ category_id: req.params.categoryId, user_id: req.userId })
      .toArray();
    res.json(
      subs.map((s) => ({
        id: String(s._id),
        category_id: s.category_id,
        name: s.name,
        created_at: s.created_at || new Date(),
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.post("/:categoryId/subtopics", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.categoryId)) return res.status(400).json({ detail: "Invalid category ID" });
    const db = getDb();
    const cat = await db.collection("categories").findOne({ _id: new ObjectId(req.params.categoryId), user_id: req.userId });
    if (!cat) return res.status(404).json({ detail: "Parent section not found" });
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ detail: "Subtopic name required" });
    const existing = await db.collection("subtopics").findOne({ category_id: req.params.categoryId, name });
    if (existing) return res.status(400).json({ detail: "Subtopic already exists" });

    const doc = { user_id: req.userId, category_id: req.params.categoryId, name, created_at: new Date() };
    const r = await db.collection("subtopics").insertOne(doc);
    res.status(201).json({ id: String(r.insertedId), category_id: doc.category_id, name, created_at: doc.created_at });
  } catch (err) {
    next(err);
  }
});

router.patch("/subtopics/:subtopicId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.subtopicId)) return res.status(400).json({ detail: "Invalid ID" });
    const db = getDb();
    const sub = await db.collection("subtopics").findOne({ _id: new ObjectId(req.params.subtopicId), user_id: req.userId });
    if (!sub) return res.status(404).json({ detail: "Subtopic not found" });
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ detail: "Name required" });

    const existing = await db.collection("subtopics").findOne({ category_id: sub.category_id, name });
    if (existing && String(existing._id) !== req.params.subtopicId) {
      return res.status(400).json({ detail: "Subtopic name already in use" });
    }
    const updated = await db
      .collection("subtopics")
      .findOneAndUpdate({ _id: new ObjectId(req.params.subtopicId) }, { $set: { name } }, { returnDocument: "after" });

    const cat = ObjectId.isValid(sub.category_id)
      ? await db.collection("categories").findOne({ _id: new ObjectId(sub.category_id) })
      : null;
    if (cat && sub.name !== name) {
      await db.collection("problems").updateMany(
        {
          user_id: req.userId,
          $or: [{ category: cat.name }, { section: cat.name }],
          $and: [{ $or: [{ subtopic: sub.name }, { subsection: sub.name }] }],
        },
        { $set: { subtopic: name, subsection: name } }
      );
    }

    res.json({ id: String(updated._id), category_id: updated.category_id, name: updated.name, created_at: updated.created_at });
  } catch (err) {
    next(err);
  }
});

router.delete("/subtopics/:subtopicId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.subtopicId)) return res.status(400).json({ detail: "Invalid ID" });
    const db = getDb();
    const r = await db.collection("subtopics").deleteOne({ _id: new ObjectId(req.params.subtopicId), user_id: req.userId });
    if (r.deletedCount === 0) return res.status(404).json({ detail: "Subtopic not found" });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
