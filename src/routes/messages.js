// routes/messages.js
const express = require("express");
const Message = require("../models/Message");
const Room = require("../models/Room");
const { authMiddleware } = require("../middleware/auth");
const { sendTelegram } = require("../utils/telegramClient");
const { asyncHandler, AppError } = require("../middleware/errorHandler");
const User = require("../models/User"); // We need User model for sender info

const router = express.Router();

/* ------------------------- GET MESSAGES BY ROOM ------------------------- */
router.get(
  "/:roomId",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { roomId } = req.params;
    const { _id: userId, role } = req.user;

    const room = await Room.findById(roomId).lean();
    if (!room) throw new AppError("Room not found", 404);

    // 🔒 SECURITY (Critical):
    // Added a check to ensure the user is authorized to see this room.
    const isMember = room.members.some((m) => m.equals(userId));
    const isAdmin = room.createdBy.equals(userId);
    const isSuperAdmin = room.superAdminId.equals(userId);

    if (role === "user" && !isMember) {
      throw new AppError("Forbidden: Not a member of this room", 403);
    }
    if (role === "admin" && !isAdmin) {
      throw new AppError("Forbidden: You do not own this room", 403);
    }
    if (role === "superadmin" && !isSuperAdmin) {
      throw new AppError("Forbidden: You do not have access to this room", 403);
    }
    // --- End Security Fix ---

    const msgs = await Message.find({ roomId })
      .populate("sender", "firstName lastName role photoURL") // NOTE: Populate sender info
      .sort({ createdAt: 1 })
      .lean();
    res.json({ success: true, messages: msgs });
  })
);

/* --------------------------- POST NEW MESSAGE --------------------------- */
router.post(
  "/",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { roomId, text } = req.body;
    const user = req.user; // We already have the authenticated user

    const room = await Room.findById(roomId);
    if (!room) throw new AppError("Room not found", 404);

    // ⚡ PERFORMANCE: Validation logic moved here from Message.pre('save')
    if (user.role === "user" && !room.members.some((m) => m.equals(user._id))) {
      throw new AppError("User not a member of this room", 403);
    }
    // Add similar checks for admin/superadmin if they aren't owners
    if (user.role === "admin" && !room.createdBy.equals(user._id)) {
      throw new AppError("Admin does not own this room", 403);
    }
    // --- End Performance Fix ---

    const msg = await Message.create({
      roomId,
      sender: user.id,
      senderType: "app",
      text,
      from: "web",
      status: "sent",
      syncedTo: ["web"], // 'pre' hook will no longer add this
    });

    try {
      // NOTE: We send to Telegram via the admin who *created* the room
      await sendTelegram(room.createdBy, room.telegramChatId, text);
      msg.syncedTo.push("telegram");
      msg.status = "delivered";
      await msg.save();
    } catch (e) {
      console.error("Telegram send error:", e.message);
      // NOTE: The message is still saved, just not synced.
    }

    const io = req.app.get("io");

    // 📡 SOCKET: Standardized payload. Send all necessary info to the client.
    const senderPayload = {
      _id: user._id,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
    };

    const messagePayload = {
      _id: msg._id,
      roomId: msg.roomId,
      text: msg.text,
      from: "web",
      createdAt: msg.createdAt, // NOTE: Send timestamp
      sender: senderPayload,
    };

    io.to(String(roomId)).emit("message:new", messagePayload);

    res.json({ success: true, id: msg._id, message: messagePayload });
  })
);

module.exports = router;
