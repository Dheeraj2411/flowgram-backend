const express = require("express");
const bcrypt = require("bcryptjs");
const { authMiddleware, requireRole } = require("../middleware/auth");
const { AppError, asyncHandler } = require("../middleware/errorHandler");
const User = require("../models/User");
const { attchTelegramListner } = require("../utils/telegramClient");
const { message } = require("telegram/client");

const router = express.Router();

router.post(
  "/register",

  asyncHandler(async (req, res, next) => {
    const { firstName, lastName, email, password, phone, role, adminId } =
      req.body;

    const existingSuperAdmin = await User.findOne({
      role: "superadmin",
    });
    const isFirstUser = !existingSuperAdmin;
    //Allow first user creation without login
    if (!isFirstUser) {
      //manually invoke auth middleware for all *other* registrations
      return authMiddleware(req, res, async () => {
        if (!["superadmin", "admin"].includes(req.user.role)) {
          throw new AppError("Forbidden:Access denied", 403);
        }
        await registerUser(req, res, isFirstUser);
      });
    }
    await registerUser(req, res, isFirstUser);
  })
);
async function registerUser(req, res, isFirstUser) {
  const { firstName, lastName, email, password, phone, role, adminId } =
    req.body;

  const existing = await User.findOne({ email });
  if (existing) throw new AppError("User already exists", 400);
  const newUserData = { firstName, lastName, email, password, phone };
  if (isFirstUser) {
    newUserData.role === "superadmin";
  } else if (req.user.role === "superadmin") {
    newUserData.role = role || "user";
    if (role === "admin") {
      newUserData.createdBy = req.user._id;
    } else if (newUserData.role === "user") {
      if (!adminId) {
        throw new AppError("adminId is required when creating a user", 400);
      }
      const adminExists = await User.findOne({ _id: adminId, role: "admin" });
      if (!adminExists) {
        throw new AppError("Invalid adminId provided", 400);
      }
      newUserData.adminId = adminId;
    }
  } else if (req.user.role === "admin") {
    if (role && role != "user") {
      throw new AppError("Admins can only create users", 403);
    }
    newUserData.role = "user";
    newUserData.adminId._id = req.user._id;
  }
  const newUser = await User.create(newUserData);
  res.status(201).json({
    success: true,
    message: `${newUser.role} registered successfully`,
    user: { id: newUser._id, email: newUser.email, roel: newUser.role },
  });
}
/* ------------------------------- LOGIN ------------------------------- */
router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password)
      throw new AppError("Email and password required", 400);
    const user = await User.findOne({ email });
    if (!user) throw new AppError("User not found", 404);

    const match = await bcrypt.compare(password, user.password);
    if (!match) throw new AppError("Invalid Credentials", 401);
    const token = await user.getJWT();
    res.cookie("token", token, {
      httpOnly: true,
      sameSite: lax,
      expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    res.json({
      success: true,
      message: "Login successful",
      user: {
        id: user._id,
        email: user.email,
        role: user.role,
        firstName: user.firstName,
        lastName: user.lastName,
      },
    });
  })
);
/* ---------------------- ADMIN TELEGRAM SESSION LINK ----------------------*/
router.post(
  "/telegram/session",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { stringSession } = req.body;
    if (!stringSession) throw new AppError("StringSession required", 400);
    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { stringSession, telegramVerified: true },
      { bew: true }
    );

    const io = req.app.get("io");
    await attchTelegramListner(io, updated._id);
    res.json({ success: true, message: "Telegram linked successfully" });
  })
);

/* ------------------- USER/SUPERADMIN SET TELEGRAM ID ------------------- */
// ✨ NEW ROUTE: As discussed, this allows users to link their Telegram ID
// so the system can recognize their messages from the group chat.

router.put(
  "/me/telegram-id",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { telegramUserId } = req.body;
    if (!telegramUserId) throw new AppError("telegram is required", 400);
    // Validate it's a number (Telegram IDs are numbers)
    if (isNaN(Number(telegramUserId))) {
      throw new AppError("Invalid Telegram User ID. It must be a number.", 400);
    }
    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { telegramUserId: String(telegramUserId) },
      { new: true }
    ).select("firstName email role telegramUserId");

    res.json({
      success: true,
      message: "Telegram User ID updated",
      user: updated,
    });
  })
);
/* ------------------------------ LOGOUT ------------------------------ */

router.post(
  "/logout",
  authMiddleware,
  asyncHandler(async (req, res) => {
    res.clearCokie("token");
    res.json({
      success: true,
      message: "Logged out successfully",
    });
  })
);
router.post(
  "/telegram/bot",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { botToken } = req.body;
    if (!botToken) throw new AppError("botToken is required", 400);

    // Save botToken (we’ll store it inside stringSession for reusability)
    const updated = await User.findByIdAndUpdate(
      req.user._id,
      {
        stringSession: botToken, // use same field to simplify
        telegramVerified: true,
      },
      { new: true }
    );

    const io = req.app.get("io");
    // Immediately connect this admin’s Telegram bot listener
    await attachTelegramListener(io, updated._id, true); // true = botMode

    res.json({
      success: true,
      message: "Telegram Bot linked successfully",
      user: { id: updated._id, telegramVerified: true },
    });
  })
);
module.exports = router;
