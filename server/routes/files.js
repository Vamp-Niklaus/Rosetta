import { Router } from "express";
import fs from "fs";
import multer from "multer";
import path from "path";
import { ObjectId } from "mongodb";
import { requireUser } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();
const uploadDirRoot = path.resolve(process.env.UPLOAD_DIR || "./uploads");
fs.mkdirSync(uploadDirRoot, { recursive: true });

const ALLOWED_EXT = {
  ".pdf": "pdf",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".webp": "image",
  ".svg": "image",
  ".md": "md",
  ".markdown": "md",
  ".txt": "md",
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(uploadDirRoot, req.userId);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const safeName = path.basename(file.originalname || "upload").replace(/[^a-zA-Z0-9._-]/g, "_");
    const dir = path.join(uploadDirRoot, req.userId);
    let dest = safeName;
    let counter = 1;
    const ext = path.extname(safeName);
    const stem = path.basename(safeName, ext);
    while (fs.existsSync(path.join(dir, dest))) {
      dest = `${stem}_${counter++}${ext}`;
    }
    cb(null, dest);
  },
});

const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });

const folderOut = (f) => ({
  id: String(f._id),
  parent_id: f.parent_id ? String(f.parent_id) : null,
  name: f.name,
  created_at: f.created_at || new Date(),
});

const itemOut = (i) => ({
  id: String(i._id),
  folder_id: i.folder_id ? String(i.folder_id) : null,
  type: i.type || "note",
  title: i.title || "",
  content: i.content || "",
  url: i.url || "",
  tags: Array.isArray(i.tags) ? i.tags : [],
  file_path: i.file_path || null,
  updated_at: i.updated_at || new Date(),
});

router.get("/folders", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const docs = await db.collection("folders").find({ user_id: req.userId }).toArray();
    res.json(docs.map(folderOut));
  } catch (err) {
    next(err);
  }
});

router.post("/folders", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ detail: "Folder name required" });
    const doc = {
      user_id: req.userId,
      parent_id: req.body?.parent_id ? String(req.body.parent_id) : null,
      name,
      created_at: new Date(),
    };
    const r = await db.collection("folders").insertOne(doc);
    res.status(201).json(folderOut({ ...doc, _id: r.insertedId }));
  } catch (err) {
    next(err);
  }
});

router.patch("/folders/:folderId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.folderId)) return res.status(400).json({ detail: "Invalid folder ID" });
    const db = getDb();
    const upd = {};
    if (req.body?.name !== undefined) upd.name = String(req.body.name).trim();
    if (req.body?.parent_id !== undefined) upd.parent_id = req.body.parent_id ? String(req.body.parent_id) : null;
    const updated = await db
      .collection("folders")
      .findOneAndUpdate({ _id: new ObjectId(req.params.folderId), user_id: req.userId }, { $set: upd }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Folder not found" });
    res.json(folderOut(updated));
  } catch (err) {
    next(err);
  }
});

router.delete("/folders/:folderId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.folderId)) return res.status(400).json({ detail: "Invalid folder ID" });
    const db = getDb();
    const r = await db.collection("folders").deleteOne({ _id: new ObjectId(req.params.folderId), user_id: req.userId });
    if (r.deletedCount === 0) return res.status(404).json({ detail: "Folder not found" });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.get("/items", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const flt = { user_id: req.userId };
    if (req.query.folder_id !== undefined) flt.folder_id = String(req.query.folder_id);
    const docs = await db.collection("file_items").find(flt).toArray();
    res.json(docs.map(itemOut));
  } catch (err) {
    next(err);
  }
});

router.post("/items", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const b = req.body || {};
    const doc = {
      user_id: req.userId,
      folder_id: b.folder_id ? String(b.folder_id) : null,
      type: b.type || "note",
      title: String(b.title || "Untitled"),
      content: String(b.content || ""),
      url: String(b.url || ""),
      tags: Array.isArray(b.tags) ? b.tags : [],
      file_path: null,
      updated_at: new Date(),
    };
    const r = await db.collection("file_items").insertOne(doc);
    res.status(201).json(itemOut({ ...doc, _id: r.insertedId }));
  } catch (err) {
    next(err);
  }
});

router.patch("/items/:itemId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.itemId)) return res.status(400).json({ detail: "Invalid item ID" });
    const db = getDb();
    const b = req.body || {};
    const upd = { updated_at: new Date() };
    if (b.folder_id !== undefined) upd.folder_id = b.folder_id ? String(b.folder_id) : null;
    if (b.title !== undefined) upd.title = String(b.title);
    if (b.content !== undefined) upd.content = String(b.content);
    if (b.url !== undefined) upd.url = String(b.url);
    if (b.tags !== undefined) upd.tags = Array.isArray(b.tags) ? b.tags : [];

    const updated = await db
      .collection("file_items")
      .findOneAndUpdate({ _id: new ObjectId(req.params.itemId), user_id: req.userId }, { $set: upd }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Item not found" });
    res.json(itemOut(updated));
  } catch (err) {
    next(err);
  }
});

router.delete("/items/:itemId", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.itemId)) return res.status(400).json({ detail: "Invalid item ID" });
    const db = getDb();
    const item = await db.collection("file_items").findOne({ _id: new ObjectId(req.params.itemId), user_id: req.userId });
    if (!item) return res.status(404).json({ detail: "Item not found" });
    if (item.file_path && fs.existsSync(item.file_path)) {
      fs.unlinkSync(item.file_path);
    }
    await db.collection("file_items").deleteOne({ _id: item._id });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.post("/items/upload", requireUser, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ detail: "No file uploaded" });
    const ext = path.extname(req.file.originalname || "").toLowerCase();
    const itemType = ALLOWED_EXT[ext] || (req.file.mimetype?.startsWith("image/") ? "image" : req.file.mimetype === "application/pdf" ? "pdf" : "md");
    const content = itemType === "md" ? fs.readFileSync(req.file.path, "utf8") : "";
    const folderId = req.body?.folder_id || req.query?.folder_id || null;

    const db = getDb();
    const doc = {
      user_id: req.userId,
      folder_id: folderId ? String(folderId) : null,
      type: itemType,
      title: req.file.originalname || req.file.filename,
      content,
      url: `/uploads/${req.userId}/${req.file.filename}`,
      tags: [],
      file_path: req.file.path,
      updated_at: new Date(),
    };
    const r = await db.collection("file_items").insertOne(doc);
    res.status(201).json(itemOut({ ...doc, _id: r.insertedId }));
  } catch (err) {
    next(err);
  }
});

router.get("/items/:itemId/download", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.itemId)) return res.status(400).json({ detail: "Invalid item ID" });
    const db = getDb();
    const item = await db.collection("file_items").findOne({ _id: new ObjectId(req.params.itemId), user_id: req.userId });
    if (!item || !item.file_path) return res.status(404).json({ detail: "File not found" });
    // Resolve relative ./uploads path cleanly
    const resolved = path.resolve(item.file_path);
    if (!fs.existsSync(resolved)) return res.status(404).json({ detail: "File missing on disk" });
    res.download(resolved, item.title || path.basename(resolved));
  } catch (err) {
    next(err);
  }
});

export default router;
