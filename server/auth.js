import bcrypt from "bcryptjs";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { getDb } from "./db.js";

function secretKey() {
  return process.env.JWT_SECRET || process.env.SECRET_KEY || "change-me-in-production";
}

export function safeEq(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

export async function hashPassword(password) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(plain, hashed) {
  if (!hashed) return false;
  return bcrypt.compare(plain, hashed);
}

export function createAccessToken(userId, extra = {}) {
  return jwt.sign({ sub: String(userId), type: "access", ...extra }, secretKey(), {
    expiresIn: "30d",
  });
}

export function createRefreshToken(userId, extra = {}) {
  return jwt.sign({ sub: String(userId), type: "refresh", ...extra }, secretKey(), {
    expiresIn: "90d",
  });
}

export function decodeToken(token) {
  try {
    return jwt.verify(token, secretKey());
  } catch {
    return null;
  }
}

export function isAdminUserDoc(user) {
  if (!user) return false;
  if (user.is_admin === true || user.role === "admin") return true;
  const adminEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (adminEmails.includes(String(user.email || "").toLowerCase())) return true;
  return false;
}

export async function requireUser(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return res.status(401).json({ detail: "Not authenticated" });

  const payload = decodeToken(token);
  if (!payload || payload.type !== "access" || !payload.sub) {
    return res.status(401).json({ detail: "Invalid token" });
  }

  try {
    const db = getDb();
    if (!ObjectId.isValid(payload.sub)) {
      return res.status(401).json({ detail: "Invalid token subject" });
    }
    const user = await db.collection("users").findOne({ _id: new ObjectId(payload.sub) });
    if (!user) return res.status(401).json({ detail: "User not found" });
    req.user = user;
    req.userId = String(user._id);
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireRosettaEditor(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return res.status(401).json({ detail: "Sign in required to edit Rosetta" });

  const payload = decodeToken(token);
  if (!payload) return res.status(401).json({ detail: "Invalid token" });

  // Support legacy Rosetta admin token ({ sub: 'king' })
  if (payload.sub && payload.sub === process.env.ADMIN_USER) {
    req.isRosettaAdmin = true;
    return next();
  }

  // Support Crate user token
  if (payload.type === "access" && ObjectId.isValid(payload.sub)) {
    const db = getDb();
    const user = await db.collection("users").findOne({ _id: new ObjectId(payload.sub) });
    if (!user) return res.status(401).json({ detail: "User not found" });
    // If ADMIN_EMAILS is configured, restrict to admins; otherwise any verified user who has admin flag or if no ADMIN_EMAILS set allow signed-in owner
    const adminEmails = (process.env.ADMIN_EMAILS || "").trim();
    if (adminEmails && !isAdminUserDoc(user)) {
      return res.status(403).json({ detail: "Only workspace admins can edit public Rosetta docs" });
    }
    req.user = user;
    req.userId = String(user._id);
    return next();
  }

  return res.status(401).json({ detail: "Unauthorized" });
}
