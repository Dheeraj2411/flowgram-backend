const express = require("express");
const mongoose = require("mongoose");
const Room = require("../models/Room");
const User = require("../models/User");
const { authMiddleware, requireRole } = require("../middleware/auth");
const { asyncHandler, AppError } = require("../middleware/errorHandler");

const router = express.Router();

// --- Utility Functions ---

/**
 * Ensures the authenticated user is the creator of the room.
 * @param {object} room - The Mongoose Room document.
 * @param {string} userId - ID of the authenticated user.
 * @throws {AppError} if the user is not the owner.
 */
const checkRoomOwnership = (room, userId) => {
  if (!room.createdBy || room.createdBy.toString() !== userId.toString()) {
    throw new AppError("Forbidden: You do not own this room.", 403);
  }
};

/* ---------------------------------------------------------------------- */
/* -------------------------- ➕ CREATE ROOM ---------------------------- */
/* ---------------------------------------------------------------------- */

// @route   POST /api/rooms
// @desc    Admin creates a new chat room (limited to one per admin).
router.post(
  "/",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { name, description, telegramChatId, members = [] } = req.body;
    const adminId = req.user._id;

    // 🚨 BUG FIX: Removed incorrect reference to requireRole.user.id
    const admin = await User.findById(adminId).select("createdBy");
    if (!admin) {
      throw new AppError("Admin account not found.", 404);
    }

    // 🔒 Business Logic Check: Only one room per admin
    const existingRoom = await Room.findOne({ createdBy: adminId });
    if (existingRoom) {
      throw new AppError(
        "You have already created a room. Only one room per admin is allowed.",
        403
      );
    }

    // 1. Create the room
    const room = await Room.create({
      name,
      description,
      telegramChatId,
      createdBy: adminId,
      superAdminId: admin.createdBy, // Link the room to the SuperAdmin who created this Admin
      members: [...new Set([...members, adminId])], // Ensure admin is a member & remove duplicates
    });

    // 2. Update all room members (including the admin) to include this room ID
    await User.updateMany(
      { _id: { $in: room.members } },
      { $addToSet: { rooms: room._id } }
    );

    res.status(201).json({ success: true, room });
  })
);

/* ---------------------------------------------------------------------- */
/* ------------------------ 📚 GET ROOMS BY ROLE ------------------------ */
/* ---------------------------------------------------------------------- */

// @route   GET /api/rooms
// @desc    Gets rooms relevant to the authenticated user based on role.
router.get(
  "/",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const me = req.user;
    let filter = {};

    // 🚨 BUG FIX & Clarity: Consistent filtering based on role
    if (me.role === "admin") {
      // Admin sees rooms they created
      filter = { createdBy: me._id };
    } else if (me.role === "user") {
      // User sees rooms they are a member of
      filter = { members: me._id };
    } else if (me.role === "superadmin") {
      // SuperAdmin sees rooms linked to their managed admins' rooms
      filter = { superAdminId: me._id };
    } else {
      // Should not happen, but a safe default
      return res.json({ success: true, count: 0, rooms: [] });
    }

    const rooms = await Room.find(filter)
      .populate("createdBy", "firstName lastName email") // Show who created the room
      .select("-members") // Keep response light, members list can be large
      .lean();

    res.json({ success: true, count: rooms.length, rooms });
  })
);

/* ---------------------------------------------------------------------- */
/* ----------------------- 🧑‍🤝‍🧑 ADD MEMBER TO ROOM ------------------------ */
/* ---------------------------------------------------------------------- */

// @route   POST /api/rooms/:roomId/members
// @desc    Admin adds a user (member) to their room.
router.post(
  "/:roomId/members",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { userId } = req.body;
    const { roomId } = req.params;
    const adminId = req.user._id;

    // 1. Validation and existence checks
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      throw new AppError("Invalid User ID format", 400);
    }

    const [room, userToAdd] = await Promise.all([
      Room.findById(roomId),
      User.findById(userId),
    ]);

    if (!room) throw new AppError("Room not found", 404);
    if (!userToAdd) throw new AppError("User to add not found", 404);

    // 2. 🔒 Security: Check ownership
    checkRoomOwnership(room, adminId);

    // 3. Update both entities atomically
    const [updatedRoom, updatedUser] = await Promise.all([
      Room.findByIdAndUpdate(
        roomId,
        { $addToSet: { members: userId } },
        { new: true }
      ),
      User.findByIdAndUpdate(
        userId,
        { $addToSet: { rooms: roomId } },
        { new: true }
      ),
    ]);

    // 4. Check if the user was actually added (e.g., if already a member)
    const memberWasAdded = updatedRoom.members.some((m) => m.equals(userId));

    res.status(200).json({
      success: true,
      message: memberWasAdded
        ? "Member added successfully."
        : "User was already a member.",
      room: updatedRoom.name,
    });
  })
);

module.exports = router;
