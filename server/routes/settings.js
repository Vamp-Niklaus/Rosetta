import { Router } from "express";
import { hashPassword, isAdminUserDoc, requireUser, verifyPassword } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();

router.get("/profile", requireUser, (req, res) => {
  const u = req.user;
  res.json({
    id: String(u._id),
    email: u.email,
    is_verified: Boolean(u.is_verified ?? true),
    is_admin: isAdminUserDoc(u),
    created_at: u.created_at || new Date(),
  });
});

router.patch("/profile", requireUser, async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) return res.status(400).json({ detail: "Valid email required" });
    const db = getDb();
    const existing = await db.collection("users").findOne({ email, _id: { $ne: req.user._id } });
    if (existing) return res.status(400).json({ detail: "Email already in use" });
    const updated = await db
      .collection("users")
      .findOneAndUpdate({ _id: req.user._id }, { $set: { email } }, { returnDocument: "after" });
    res.json({
      id: String(updated._id),
      email: updated.email,
      is_verified: Boolean(updated.is_verified ?? true),
      is_admin: isAdminUserDoc(updated),
      created_at: updated.created_at || new Date(),
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/password", requireUser, async (req, res, next) => {
  try {
    const curr = String(req.body?.current_password || "");
    const nextPass = String(req.body?.new_password || "");
    if (req.user.google_id && !req.user.hashed_password) {
      return res.status(400).json({ detail: "Google signed-in accounts don't have a password" });
    }
    if (!(await verifyPassword(curr, req.user.hashed_password))) {
      return res.status(400).json({ detail: "Current password is incorrect" });
    }
    if (nextPass.length < 8) {
      return res.status(400).json({ detail: "New password must be at least 8 characters" });
    }
    const db = getDb();
    await db
      .collection("users")
      .updateOne({ _id: req.user._id }, { $set: { hashed_password: await hashPassword(nextPass) } });
    res.json({ detail: "Password updated" });
  } catch (err) {
    next(err);
  }
});

router.get("/ui-state", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const doc = await db.collection("user_ui_state").findOne({ user_id: req.userId });
    res.json({
      active_mode: doc?.active_mode || "dsa",
      selected_category_dsa: doc?.selected_category_dsa || "",
      selected_category_algo: doc?.selected_category_algo || "",
      collapsed_groups: doc?.collapsed_groups || {},
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/ui-state", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const b = req.body || {};
    const updates = {};
    if (b.active_mode !== undefined) updates.active_mode = b.active_mode;
    if (b.selected_category_dsa !== undefined) updates.selected_category_dsa = b.selected_category_dsa;
    if (b.selected_category_algo !== undefined) updates.selected_category_algo = b.selected_category_algo;
    if (b.collapsed_groups !== undefined) updates.collapsed_groups = b.collapsed_groups;

    if (!Object.keys(updates).length) {
      const doc = await db.collection("user_ui_state").findOne({ user_id: req.userId });
      return res.json({
        active_mode: doc?.active_mode || "dsa",
        selected_category_dsa: doc?.selected_category_dsa || "",
        selected_category_algo: doc?.selected_category_algo || "",
        collapsed_groups: doc?.collapsed_groups || {},
      });
    }

    const updated = await db.collection("user_ui_state").findOneAndUpdate(
      { user_id: req.userId },
      { $set: { ...updates, user_id: req.userId } },
      { upsert: true, returnDocument: "after" }
    );
    res.json({
      active_mode: updated?.active_mode || "dsa",
      selected_category_dsa: updated?.selected_category_dsa || "",
      selected_category_algo: updated?.selected_category_algo || "",
      collapsed_groups: updated?.collapsed_groups || {},
    });
  } catch (err) {
    next(err);
  }
});

export default router;
