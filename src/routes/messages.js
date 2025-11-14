const express = require("express");
const mongoose = require("mongoose");
const Message = require("../models/Message");
const Room = require("../models/Room");
const { authMiddleware } = require("../middleware/auth");
const { sendTelegram } = require("../utils/telegramClient");
const { asyncHandler, AppError } = require("../middleware/errorHandler");

const router = express.Router();

// --- Utility Functions ---

/**
 * 🔒 SECURITY: Centralized check to verify if the user is authorized for the room.
 * @param {object} room - The Mongoose Room document (lean or not).
 * @param {object} user - The authenticated user object (from req.user).
 * @throws {AppError} if the user is not authorized.
 */
const checkRoomAuthorization = (room, user) => {
  const userId = user._id;
  const { role } = user;

  const isMember = room.members?.some((m) => m.equals(userId));
  const isOwner = room.createdBy?.equals(userId);
  const isSuperAdminOwner = room.superAdminId?.equals(userId);

  // Rule 1: SuperAdmin must be the direct superAdmin owner of the room
  if (role === "superadmin" && !isSuperAdminOwner) {
    throw new AppError("Forbidden: SuperAdmin does not own this room", 403);
  }

  // Rule 2: Admin must be the direct creator/owner of the room
  if (role === "admin" && !isOwner) {
    throw new AppError("Forbidden: Admin does not own this room", 403);
  }

  // Rule 3: User must be a member of the room
  if (role === "user" && !isMember) {
    throw new AppError("Forbidden: Not a member of this room", 403);
  }

  // Allow if SuperAdmin or Admin owns it, or if User is a member
};

/* ---------------------------------------------------------------------- */
/* ---------------------- 📥 GET MESSAGES BY ROOM ----------------------- */
/* ---------------------------------------------------------------------- */

// @route   GET /api/messages/:roomId
// @desc    Retrieve all messages for a specific room.
router.get(
  "/:roomId",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { roomId } = req.params;
    const user = req.user;

    const room = await Room.findById(roomId).lean();
    if (!room) throw new AppError("Room not found", 404);

    // 🔒 Centralized Security Check
    checkRoomAuthorization(room, user);

    // Fetch messages
    const msgs = await Message.find({ roomId })
      .populate("sender", "firstName lastName role photoURL")
      .sort({ createdAt: 1 })
      .lean();

    res.json({ success: true, messages: msgs });
  })
);

/* ---------------------------------------------------------------------- */
/* ----------------------- 📤 POST NEW MESSAGE -------------------------- */
/* ---------------------------------------------------------------------- */

// @route   POST /api/messages
// @desc    Create a new message, save to DB, and send via Socket.io/Telegram.
router.post(
  "/",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { roomId, text } = req.body;
    const user = req.user;

    // Ensure required fields are present
    if (!roomId || !text)
      throw new AppError("Room ID and text are required", 400);

    const room = await Room.findById(roomId)
      .select("createdBy telegramChatId superAdminId members")
      .lean();
    if (!room) throw new AppError("Room not found", 404);

    // 🔒 Centralized Security Check (Permission to SEND to room)
    checkRoomAuthorization(room, user);

    // 1. Create message in DB
    let msg = await Message.create({
      roomId,
      sender: user._id, // Use _id for Mongoose
      senderType: "app",
      text,
      from: "web",
      status: "sent",
      syncedTo: ["web"],
    });

    // 2. Telegram Synchronization (Fire and Forget)
    try {
      // Use the room's owner (createdBy) to determine which admin's Telegram client to use
      await sendTelegram(room.createdBy, room.telegramChatId, text);

      // 💡 Update message status asynchronously
      msg.syncedTo.push("telegram");
      msg.status = "delivered";
      await msg.save();
    } catch (e) {
      console.error(`Telegram send error for room ${roomId}:`, e.message);
      // NOTE: The message remains saved with status 'sent'.
    }

    // 3. Socket.io Real-time Broadcast
    const io = req.app.get("io");

    // 📡 Prepare consistent payload (populate sender data from req.user)
    const messagePayload = {
      _id: msg._id,
      roomId: msg.roomId,
      text: msg.text,
      from: "web",
      createdAt: msg.createdAt,
      status: msg.status,
      sender: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        // Add photoURL if available on req.user
      },
    };

    io.to(String(roomId)).emit("message:new", messagePayload);

    // 4. Send HTTP Response
    res.status(201).json({ success: true, message: messagePayload });
  })
);

module.exports = router;
