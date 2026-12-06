import { Router } from "express";
import { ObjectId } from "mongodb";
import { requireRosettaEditor } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();
const LANGS = ["cpp", "java", "js", "python", "go"];

function cleanCode(c = {}) {
  return Object.fromEntries(LANGS.map((k) => [k, typeof c[k] === "string" ? c[k].slice(0, 20000) : ""]));
}

function presentEntry(e) {
  const c = e.code || {};
  return {
    ...e,
    _id: String(e._id),
    code: Object.fromEntries(LANGS.map((k) => [k, c[k] ?? e[k] ?? ""])),
  };
}

function normalizeLangOrder(order) {
  const seen = new Set();
  const out = [];
  for (const k of Array.isArray(order) ? order : []) {
    if (LANGS.includes(k) && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  for (const k of LANGS) if (!seen.has(k)) out.push(k);
  return out;
}

function normalizeHiddenLangs(hidden) {
  const valid = [...new Set((Array.isArray(hidden) ? hidden : []).filter((k) => LANGS.includes(k)))];
  return valid.length < LANGS.length ? valid : valid.slice(0, LANGS.length - 1);
}

const slugify = (t) =>
  String(t)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "section";

async function uniqueSlug(db, title) {
  const base = slugify(title);
  let slug = base;
  let n = 2;
  while (await db.collection("rosetta_sections").findOne({ slug })) {
    slug = `${base}-${n++}`;
  }
  return slug;
}

router.get("/sections", async (req, res, next) => {
  try {
    const db = getDb();
    const [sections, entries] = await Promise.all([
      db.collection("rosetta_sections").find({}).sort({ order: 1 }).toArray(),
      db.collection("rosetta_entries").find({}).sort({ order: 1, createdAt: 1 }).toArray(),
    ]);
    res.json(
      sections.map((s) => ({
        ...s,
        _id: String(s._id),
        entries: entries.filter((e) => e.section === s.slug).map(presentEntry),
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.get("/settings", async (req, res, next) => {
  try {
    const db = getDb();
    const doc = await db.collection("rosetta_settings").findOne({ key: "ui" });
    res.json({
      langOrder: normalizeLangOrder(doc?.langOrder),
      hiddenLangs: normalizeHiddenLangs(doc?.hiddenLangs),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/settings", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    const langOrder = normalizeLangOrder(req.body?.langOrder);
    const hiddenLangs = normalizeHiddenLangs(req.body?.hiddenLangs);
    await db.collection("rosetta_settings").updateOne(
      { key: "ui" },
      { $set: { key: "ui", langOrder, hiddenLangs } },
      { upsert: true }
    );
    res.json({ langOrder, hiddenLangs });
  } catch (err) {
    next(err);
  }
});

router.put("/sections/reorder", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ops = ids
      .filter((id) => ObjectId.isValid(id))
      .map((id, i) => ({
        updateOne: { filter: { _id: new ObjectId(id) }, update: { $set: { order: i } } },
      }));
    if (ops.length) await db.collection("rosetta_sections").bulkWrite(ops);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.put("/entries/reorder", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const ops = items
      .filter((it) => ObjectId.isValid(it.id))
      .map(({ id, section, order }) => ({
        updateOne: { filter: { _id: new ObjectId(id) }, update: { $set: { section, order } } },
      }));
    if (ops.length) await db.collection("rosetta_entries").bulkWrite(ops);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/sections", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    const title = String(req.body?.title || "").trim();
    if (!title) return res.status(400).json({ detail: "Title is required" });
    const slug = await uniqueSlug(db, title);
    const order = await db.collection("rosetta_sections").countDocuments();
    const doc = { slug, title, order };
    const r = await db.collection("rosetta_sections").insertOne(doc);
    res.status(201).json({ ...doc, _id: String(r.insertedId), entries: [] });
  } catch (err) {
    next(err);
  }
});

router.put("/sections/:id", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid section id" });
    const title = String(req.body?.title || "").trim();
    if (!title) return res.status(400).json({ detail: "Title is required" });
    const updated = await db
      .collection("rosetta_sections")
      .findOneAndUpdate({ _id: new ObjectId(req.params.id) }, { $set: { title } }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Section not found" });
    res.json({ ...updated, _id: String(updated._id) });
  } catch (err) {
    next(err);
  }
});

router.delete("/sections/:id", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid section id" });
    const sec = await db
      .collection("rosetta_sections")
      .findOneAndDelete({ _id: new ObjectId(req.params.id) });
    if (!sec) return res.status(404).json({ detail: "Section not found" });
    await db.collection("rosetta_entries").deleteMany({ section: sec.slug });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/entries", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    const b = req.body || {};
    const section = String(b.section || "").trim();
    if (!section) return res.status(400).json({ detail: "Section is required" });
    const order = await db.collection("rosetta_entries").countDocuments({ section });
    const now = new Date();
    const doc = {
      section,
      title: String(b.title || "").trim(),
      note: String(b.note || ""),
      code: cleanCode(b.code),
      order,
      createdAt: now,
      updatedAt: now,
    };
    const r = await db.collection("rosetta_entries").insertOne(doc);
    res.status(201).json(presentEntry({ ...doc, _id: r.insertedId }));
  } catch (err) {
    next(err);
  }
});

router.put("/entries/:id", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid entry id" });
    const b = req.body || {};
    const update = { updatedAt: new Date() };
    if (b.title !== undefined) update.title = String(b.title);
    if (b.note !== undefined) update.note = String(b.note);
    if (b.code !== undefined) update.code = cleanCode(b.code);
    const updated = await db
      .collection("rosetta_entries")
      .findOneAndUpdate({ _id: new ObjectId(req.params.id) }, { $set: update }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Entry not found" });
    res.json(presentEntry(updated));
  } catch (err) {
    next(err);
  }
});

router.delete("/entries/:id", requireRosettaEditor, async (req, res, next) => {
  try {
    const db = getDb();
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid entry id" });
    const r = await db.collection("rosetta_entries").deleteOne({ _id: new ObjectId(req.params.id) });
    if (r.deletedCount === 0) return res.status(404).json({ detail: "Entry not found" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
