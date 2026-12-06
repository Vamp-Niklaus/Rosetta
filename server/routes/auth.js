import { Router } from "express";
import { ObjectId } from "mongodb";
import {
  createAccessToken,
  createRefreshToken,
  decodeToken,
  hashPassword,
  isAdminUserDoc,
  requireUser,
  safeEq,
  verifyPassword,
} from "../auth.js";
import { getDb } from "../db.js";

const router = Router();

function setRefreshCookie(res, token) {
  const isProd = process.env.NODE_ENV === "production";
  res.cookie("refresh_token", token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    maxAge: 90 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

router.post("/register", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!email || !email.includes("@")) return res.status(400).json({ detail: "Valid email required" });
    if (password.length < 6) return res.status(400).json({ detail: "Password must be at least 6 characters" });

    const db = getDb();
    const existing = await db.collection("users").findOne({ email });
    if (existing) return res.status(400).json({ detail: "Email already registered" });

    const now = new Date();
    const result = await db.collection("users").insertOne({
      email,
      hashed_password: await hashPassword(password),
      is_verified: true,
      google_id: null,
      created_at: now,
    });

    const uid = String(result.insertedId);
    const access_token = createAccessToken(uid);
    const refresh_token = createRefreshToken(uid);
    setRefreshCookie(res, refresh_token);
    res.status(201).json({ access_token, token_type: "bearer", refresh_token });
  } catch (err) {
    next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!email || !password) return res.status(400).json({ detail: "Email and password required" });

    const db = getDb();
    const user = await db.collection("users").findOne({ email });

    if (!user || !(await verifyPassword(password, user.hashed_password))) {
      // Also allow ADMIN_USER + ADMIN_PASSWORD login if configured
      if (
        process.env.ADMIN_USER &&
        process.env.ADMIN_PASSWORD &&
        safeEq(email, process.env.ADMIN_USER.toLowerCase()) &&
        safeEq(password, process.env.ADMIN_PASSWORD)
      ) {
        let adminDoc = await db.collection("users").findOne({ email: `${process.env.ADMIN_USER.toLowerCase()}@rosetta.local` });
        if (!adminDoc) {
          const ins = await db.collection("users").insertOne({
            email: `${process.env.ADMIN_USER.toLowerCase()}@rosetta.local`,
            hashed_password: await hashPassword(password),
            is_verified: true,
            is_admin: true,
            created_at: new Date(),
          });
          adminDoc = { _id: ins.insertedId };
        }
        const uid = String(adminDoc._id);
        const access_token = createAccessToken(uid);
        const refresh_token = createRefreshToken(uid);
        setRefreshCookie(res, refresh_token);
        return res.json({ access_token, token_type: "bearer", refresh_token });
      }
      return res.status(401).json({ detail: "Invalid credentials" });
    }

    const uid = String(user._id);
    const access_token = createAccessToken(uid);
    const refresh_token = createRefreshToken(uid);
    setRefreshCookie(res, refresh_token);
    res.json({ access_token, token_type: "bearer", refresh_token });
  } catch (err) {
    next(err);
  }
});

router.post("/google", async (req, res, next) => {
  try {
    const idToken = String(req.body?.id_token || "");
    if (!idToken) return res.status(400).json({ detail: "Missing id_token" });

    const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    if (!resp.ok) return res.status(401).json({ detail: "Invalid Google token" });
    const payload = await resp.json();

    if (process.env.GOOGLE_CLIENT_ID && payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      return res.status(401).json({ detail: "Google token audience mismatch" });
    }
    const email = String(payload.email || "").toLowerCase();
    if (!email) return res.status(400).json({ detail: "Google token missing email" });

    const db = getDb();
    const now = new Date();
    const resDoc = await db.collection("users").findOneAndUpdate(
      { email },
      {
        $setOnInsert: { created_at: now, hashed_password: null },
        $set: { google_id: payload.sub, is_verified: true },
      },
      { upsert: true, returnDocument: "after" }
    );

    const uid = String(resDoc._id);
    const access_token = createAccessToken(uid);
    const refresh_token = createRefreshToken(uid);
    setRefreshCookie(res, refresh_token);
    res.json({ access_token, token_type: "bearer", refresh_token });
  } catch (err) {
    next(err);
  }
});

router.post("/refresh", async (req, res, next) => {
  try {
    const cookies = parseCookies(req);
    const raw = req.body?.refresh_token || cookies.refresh_token;
    if (!raw) return res.status(401).json({ detail: "Missing refresh token" });

    const payload = decodeToken(raw);
    if (!payload || payload.type !== "refresh" || !ObjectId.isValid(payload.sub)) {
      return res.status(401).json({ detail: "Invalid refresh token" });
    }

    const db = getDb();
    const user = await db.collection("users").findOne({ _id: new ObjectId(payload.sub) });
    if (!user) return res.status(401).json({ detail: "User not found" });

    const uid = String(user._id);
    const access_token = createAccessToken(uid);
    const refresh_token = createRefreshToken(uid);
    setRefreshCookie(res, refresh_token);
    res.json({ access_token, token_type: "bearer", refresh_token });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", (req, res) => {
  res.clearCookie("refresh_token", { path: "/" });
  res.json({ ok: true });
});

router.get("/me", requireUser, (req, res) => {
  const u = req.user;
  res.json({
    id: String(u._id),
    email: u.email,
    is_verified: Boolean(u.is_verified ?? true),
    is_admin: isAdminUserDoc(u),
    created_at: u.created_at || new Date(),
  });
});

export default router;
