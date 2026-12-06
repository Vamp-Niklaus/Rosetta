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
  thumbnail_url: i.thumbnail_url || "",
  favicon_url: i.favicon_url || "",
  file_path: i.file_path || null,
  updated_at: i.updated_at || new Date(),
});

const previewCache = new Map();

function isPrivateHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h || h === "localhost" || h === "::1" || h === "[::1]" || h.endsWith(".local")) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  const m172 = /^172\.(\d+)\./.exec(h);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function extractYouTubeVideoId(u) {
  const host = u.hostname.toLowerCase();
  if (host === "youtu.be") return u.pathname.replace(/^\/+/, "").split("/")[0] || "";
  if (host.includes("youtube.com")) {
    if (u.searchParams.get("v")) return u.searchParams.get("v") || "";
    const m = /^\/(shorts|embed|live)\/([^/?#]+)/.exec(u.pathname);
    if (m) return m[2];
  }
  return "";
}

function resolveMaybeUrl(raw, baseUrl) {
  if (!raw) return "";
  try {
    return new URL(raw.trim(), baseUrl).href;
  } catch {
    return "";
  }
}

async function fetchLinkMetadata(rawUrl) {
  const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    return { thumbnail_url: "", favicon_url: "", title: "" };
  }
  if (!["http:", "https:"].includes(parsed.protocol) || isPrivateHost(parsed.hostname)) {
    return { thumbnail_url: "", favicon_url: "", title: "" };
  }

  const cacheKey = parsed.href;
  if (previewCache.has(cacheKey)) return previewCache.get(cacheKey);

  const defaultFavicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=64`;
  let result = { thumbnail_url: "", favicon_url: defaultFavicon, title: "" };

  const ytVid = extractYouTubeVideoId(parsed);
  if (parsed.hostname.toLowerCase().includes("youtube.com") || parsed.hostname.toLowerCase() === "youtu.be") {
    if (ytVid) {
      result.thumbnail_url = `https://i.ytimg.com/vi/${ytVid}/hqdefault.jpg`;
    }
    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.href)}&format=json`,
        { signal: AbortSignal.timeout(3500) },
      );
      if (oembedRes.ok) {
        const data = await oembedRes.json();
        if (data?.thumbnail_url) result.thumbnail_url = data.thumbnail_url;
        if (data?.title) result.title = String(data.title);
      }
    } catch {}
  } else {
    try {
      const res = await fetch(parsed.href, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; RosettaWorkspace/1.0)" },
        redirect: "follow",
        signal: AbortSignal.timeout(3500),
      });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("text/html")) {
        const reader = res.body?.getReader();
        let html = "";
        if (reader) {
          const dec = new TextDecoder();
          while (html.length < 48_000) {
            const { done, value } = await reader.read();
            if (done) break;
            html += dec.decode(value, { stream: true });
          }
          reader.cancel().catch(() => {});
        } else {
          html = (await res.text()).slice(0, 48_000);
        }

        const ogImg =
          /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ||
          /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html)?.[1];
        const ogTitle =
          /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ||
          /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1];
        const iconHref =
          /<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i.exec(html)?.[1] ||
          /<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*icon[^"']*["']/i.exec(html)?.[1];

        if (ogImg) result.thumbnail_url = resolveMaybeUrl(ogImg, res.url || parsed.href);
        if (ogTitle) result.title = ogTitle.trim();
        if (iconHref) result.favicon_url = resolveMaybeUrl(iconHref, res.url || parsed.href) || defaultFavicon;
      }
    } catch {}
  }

  if (previewCache.size >= 500) {
    const oldest = previewCache.keys().next().value;
    if (oldest !== undefined) previewCache.delete(oldest);
  }
  previewCache.set(cacheKey, result);
  return result;
}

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

router.get("/items/link-preview", requireUser, async (req, res, next) => {
  try {
    const rawUrl = String(req.query.url || "").trim();
    if (!rawUrl) return res.json({ thumbnail_url: "", favicon_url: "", title: "" });
    const meta = await fetchLinkMetadata(rawUrl);
    res.json(meta);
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
    const type = b.type || "note";
    const urlStr = String(b.url || "");
    let thumbnailUrl = String(b.thumbnail_url || "");
    let faviconUrl = String(b.favicon_url || "");

    // Instant synchronous favicon + YouTube video thumbnail (no blocking network scrape!)
    if (type === "link" && urlStr) {
      try {
        const parsed = new URL(/^https?:\/\//i.test(urlStr) ? urlStr : `https://${urlStr}`);
        if (!faviconUrl) {
          faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=64`;
        }
        const ytVid = extractYouTubeVideoId(parsed);
        if (!thumbnailUrl && ytVid) {
          thumbnailUrl = `https://i.ytimg.com/vi/${ytVid}/hqdefault.jpg`;
        }
      } catch {}
    }

    const doc = {
      user_id: req.userId,
      folder_id: b.folder_id ? String(b.folder_id) : null,
      type,
      title: String(b.title || "Untitled"),
      content: String(b.content || ""),
      url: urlStr,
      tags: Array.isArray(b.tags) ? b.tags : [],
      thumbnail_url: thumbnailUrl,
      favicon_url: faviconUrl,
      file_path: null,
      updated_at: new Date(),
    };
    const r = await db.collection("file_items").insertOne(doc);
    res.status(201).json(itemOut({ ...doc, _id: r.insertedId }));

    // Non-blocking background enrichment for playlist/OG thumbnail
    if (type === "link" && urlStr && !thumbnailUrl) {
      fetchLinkMetadata(urlStr)
        .then((meta) => {
          if (meta && (meta.thumbnail_url || meta.favicon_url)) {
            return db.collection("file_items").updateOne(
              { _id: r.insertedId },
              {
                $set: {
                  ...(meta.thumbnail_url ? { thumbnail_url: meta.thumbnail_url } : {}),
                  ...(meta.favicon_url ? { favicon_url: meta.favicon_url } : {}),
                },
              },
            );
          }
        })
        .catch(() => {});
    }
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
    if (b.thumbnail_url !== undefined) upd.thumbnail_url = String(b.thumbnail_url || "");
    if (b.favicon_url !== undefined) upd.favicon_url = String(b.favicon_url || "");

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
