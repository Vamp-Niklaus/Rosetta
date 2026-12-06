import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { connectDb, getDb } from "./db.js";
import authRouter from "./routes/auth.js";
import chatRouter from "./routes/chat.js";
import filesRouter from "./routes/files.js";
import journalRouter from "./routes/journal.js";
import problemsRouter from "./routes/problems.js";
import rosettaRouter from "./routes/rosetta.js";
import sectionsRouter from "./routes/sections.js";
import settingsRouter from "./routes/settings.js";
import vaultRouter from "./routes/vault.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const app = express();
app.use(express.json({ limit: "2mb" }));

// Uploaded user files
const uploadDir = path.resolve(process.env.UPLOAD_DIR || "./uploads");
fs.mkdirSync(uploadDir, { recursive: true });
app.use("/uploads", express.static(uploadDir));

// Health check
app.get("/api/health", (req, res) => {
  let dbOk = false;
  try {
    dbOk = Boolean(getDb());
  } catch {}
  res.json({ ok: true, db: dbOk });
});

// Unified API v1 routes
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/rosetta", rosettaRouter);
app.use("/api/v1/problems", problemsRouter);
app.use("/api/v1/sections", sectionsRouter);
app.use("/api/v1", filesRouter);
app.use("/api/v1/vault", vaultRouter);
app.use("/api/v1/journal", journalRouter);
app.use("/api/v1/settings", settingsRouter);
app.use("/api/v1/chat", chatRouter);

// Serve built Vite SPA in production (or when dist/ exists)
const distDir = path.join(rootDir, "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("/{*splat}", (req, res, next) => {
    if (req.path.startsWith("/api/") || req.path.startsWith("/uploads/")) return next();
    res.sendFile(path.join(distDir, "index.html"));
  });
}

// JSON error middleware
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ detail: err.message || "Internal server error" });
});

const port = Number(process.env.PORT || 3000);
connectDb()
  .then(() => {
    app.listen(port, () => console.log(`Rosetta Workspace running on port ${port}`));
  })
  .catch((err) => {
    console.error("Mongo connection failed:", err.message);
    process.exit(1);
  });
