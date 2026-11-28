import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { recordAuditLog } from "../models/AuditLog.js";
import { requireAuth } from "../middleware/requireAuth.js";

const router = Router();

router.post("/login", async (req: Request, res: Response) => {
  const { username, password } = req.body ?? {};
  if (
    typeof username !== "string" ||
    typeof password !== "string" ||
    !username.trim() ||
    !password
  ) {
    return res
      .status(400)
      .json({ error: "Username and password are required" });
  }

  const normalizedUsername = username.trim().toLowerCase();
  const user = await User.findOne({ where: { username: normalizedUsername } });
  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  req.session.regenerate((err: unknown) => {
    if (err) {
      return res.status(500).json({ error: "Session initialization failed" });
    }
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.fullName = user.full_name;

    void recordAuditLog({
      user_id: user.id,
      entity_type: "auth",
      entity_id: String(user.id),
      action: "LOGIN",
      before_state: null,
      after_state: { username: user.username },
    }).catch(() => {});

    return res.json({
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
      },
    });
  });
});

router.post("/logout", requireAuth, (req: Request, res: Response) => {
  const userId = req.session.userId ?? null;
  req.session.destroy((err: unknown) => {
    if (err) {
      return res.status(500).json({ error: "Failed to log out" });
    }
    res.clearCookie("kenean.sid");
    if (userId !== null) {
      void recordAuditLog({
        user_id: userId,
        entity_type: "auth",
        entity_id: String(userId),
        action: "LOGOUT",
        before_state: null,
        after_state: null,
      }).catch(() => {});
    }
    return res.json({ ok: true });
  });
});

router.get("/me", requireAuth, (req: Request, res: Response) => {
  return res.json({
    user: {
      id: req.session.userId,
      username: req.session.username,
      full_name: req.session.fullName,
    },
  });
});

export default router;
