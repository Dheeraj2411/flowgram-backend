const express = require("express");
const bcrypt = require("bcryptjs");
const { authMiddleware, requireRole } = require("../middleware/auth");
const { AppError, asyncHandler } = require("../middleware/errorHandler");
const User = require("../models/User");

// Renamed for standard practice and consistency (if applicable in your setup)
const { attachTelegramListener } = require("../utils/telegramClient");

const router = express.Router();

// --- Utility Functions for Reusability ---

/**
 * Generates a JWT token for the user. (Assumes getJWT is a User model method)
 * @param {object} user - Mongoose User document
 * @returns {string} JWT token
 */
const generateTokenAndSetCookie = async (user, res) => {
  const token = await user.getJWT();

  // Cookie settings
  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production", // Set secure in production
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
  return token;
};

/**
 * Extracts and formats common user data for API responses.
 * @param {object} user - Mongoose User document
 * @returns {object} Clean user data
 */
const getCleanUserData = (user) => ({
  id: user._id,
  email: user.email,
  role: user.role,
  firstName: user.firstName,
  lastName: user.lastName,
  telegramUserId: user.telegramUserId,
});

/* ---------------------------------------------------------------------- */
/* ------------------------ 🔑 REGISTER USER (CREATION) ------------------- */
/* ---------------------------------------------------------------------- */

/**
 * Core registration logic shared by the /register route and the manual auth check.
 * @param {object} req - Express request object
 * @param {object} res - Express response object
 * @param {boolean} isFirstUser - Flag for first user setup
 */
async function registerUser(req, res, isFirstUser) {
  const { firstName, lastName, email, password, phone, role, adminId } =
    req.body;

  // Input validation (Simplified, integrate express-validator for production)
  if (!firstName || !email || !password) {
    throw new AppError("firstName, email, and password are required", 400);
  }

  const emailNorm = email.toLowerCase().trim();
  const existing = await User.findOne({ email: emailNorm });
  if (existing) throw new AppError("User already exists", 400);

  const newUserData = {
    firstName,
    lastName,
    email: emailNorm,
    password,
    phone,
  };

  // --- Role and Hierarchy Logic ---
  if (isFirstUser) {
    // 🚨 BUG FIX: Use = for assignment, not === for comparison
    newUserData.role = "superadmin";
  } else if (req.user.role === "superadmin") {
    const targetRole = role || "user"; // Default to 'user'

    if (targetRole === "superadmin") {
      throw new AppError("Forbidden: Cannot create another superadmin", 403);
    }

    newUserData.role = targetRole;
    newUserData.createdBy = req.user._id;

    if (targetRole === "user") {
      if (!adminId) {
        // SuperAdmin directly creating a user should assign an admin (or self)
        throw new AppError("adminId is required when creating a user", 400);
      }
      const adminExists = await User.findOne({ _id: adminId, role: "admin" });
      if (!adminExists) {
        throw new AppError("Invalid adminId provided", 400);
      }
      newUserData.adminId = adminId;
    }
  } else if (req.user.role === "admin") {
    // Admin can only create 'user' role
    if (role && role !== "user") {
      throw new AppError("Admins can only create users", 403);
    }
    newUserData.role = "user";
    // 🚨 BUG FIX: Assign the Admin's ID directly, not to a nested property
    newUserData.adminId = req.user._id;
    newUserData.createdBy = req.user._id;
  } else {
    // Should be caught by the prior check, but good for safety
    throw new AppError("Forbidden: Access denied for user creation", 403);
  }

  const newUser = await User.create(newUserData);

  // For first user (SuperAdmin) or auto-login scenarios, send token/user data
  let token = null;
  if (isFirstUser) {
    token = await generateTokenAndSetCookie(newUser, res);
  }

  res.status(201).json({
    success: true,
    message: `${newUser.role} registered successfully`,
    user: getCleanUserData(newUser),
    ...(token && { token }), // Include token if generated
  });
}

// Route to handle registration
router.post(
  "/register",
  asyncHandler(async (req, res, next) => {
    const existingSuperAdmin = await User.findOne({ role: "superadmin" });
    const isFirstUser = !existingSuperAdmin;

    if (!isFirstUser) {
      // Manually run authMiddleware for all non-first registrations
      return authMiddleware(req, res, async () => {
        if (!["superadmin", "admin"].includes(req.user.role)) {
          throw new AppError(
            "Forbidden: Only SuperAdmin/Admin can create users",
            403
          );
        }
        await registerUser(req, res, isFirstUser);
      });
    }
    // First user case
    await registerUser(req, res, isFirstUser);
  })
);

/* ---------------------------------------------------------------------- */
/* ------------------------------- 🔓 LOGIN ------------------------------- */
/* ---------------------------------------------------------------------- */

router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
      throw new AppError("Email and password required", 400);
    }

    const emailNorm = email.toLowerCase().trim();
    const user = await User.findOne({ email: emailNorm });
    if (!user) throw new AppError("Invalid Credentials", 401);

    const match = await bcrypt.compare(password, user.password);
    if (!match) throw new AppError("Invalid Credentials", 401);

    await generateTokenAndSetCookie(user, res); // Sets the cookie

    res.json({
      success: true,
      message: "Login successful",
      user: getCleanUserData(user),
      token: await user.getJWT(), // Send token in JSON for frontend access
    });
  })
);

/* ---------------------------------------------------------------------- */
/* ------------------------------- 🚪 LOGOUT ------------------------------ */
/* ---------------------------------------------------------------------- */

router.post(
  "/logout",
  authMiddleware,
  asyncHandler(async (req, res) => {
    // 🚨 BUG FIX: Renamed res.clearCokie to res.clearCookie
    res.clearCookie("token");
    res.json({
      success: true,
      message: "Logged out successfully",
    });
  })
);

/* ---------------------------------------------------------------------- */
/* ----------------- 🔗 ADMIN TELEGRAM CREDENTIALS (SESSION/BOT) ----------------- */
/* ---------------------------------------------------------------------- */

// Route for ADMIN linking Telegram String Session
router.post(
  "/telegram/session",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { stringSession } = req.body;
    if (!stringSession) throw new AppError("StringSession required", 400);

    // 🚨 BUG FIX: Renamed 'bew' to 'new' in findByIdAndUpdate options
    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { stringSession, telegramVerified: true },
      { new: true }
    ).select("-password");

    const io = req.app.get("io");
    // 🚨 BUG FIX: Renamed 'attchTelegramListner' to 'attachTelegramListener'
    await attachTelegramListener(io, updated._id);

    res.json({ success: true, message: "Telegram linked successfully" });
  })
);

// Route for ADMIN linking Telegram Bot Token
router.post(
  "/telegram/bot",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { botToken } = req.body;
    if (!botToken) throw new AppError("botToken is required", 400);

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      {
        stringSession: botToken,
        telegramVerified: true,
      },
      { new: true }
    ).select("-password");

    const io = req.app.get("io");
    await attachTelegramListener(io, updated._id, true); // true = botMode

    res.json({
      success: true,
      message: "Telegram Bot linked successfully",
      user: { id: updated._id, telegramVerified: updated.telegramVerified },
    });
  })
);

/* ---------------------------------------------------------------------- */
/* ------------------- 🆔 USER/SUPERADMIN SET TELEGRAM ID ------------------- */
/* ---------------------------------------------------------------------- */

router.put(
  "/me/telegram-id",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { telegramUserId } = req.body;

    // 🚨 BUG FIX: Changed error message from 'telegram is required' to 'telegramUserId is required'
    if (!telegramUserId) throw new AppError("telegramUserId is required", 400);

    // Validate it's a number (Telegram IDs are strings of numbers)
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
      user: getCleanUserData(updated),
    });
  })
);

module.exports = router;
