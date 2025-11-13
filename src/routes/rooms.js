const express = require("express");
const Room = require("../models/Room");
const User = require("../models/User");
const { authMiddleware, requireRole } = require("../middleware/auth");
const { asyncHandler, AppError } = require("../middleware/errorHandler");
const router = express.Router();

/* ----------------------------- CREATE ROOM ----------------------------- */

router.post(
  "/",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { name, description, telegramChatId, members = [] } = req.body;

    const admin = await User.findById(requireRole.user.id);
    if (!admin)
      throw new AppError("Admin is not associated with a superAdmin", 400);
    const existingRoom = await Room.findOne({ createdBy: req.user.id });
    if (existingRoom)
      throw new AppError(
        "You already created a room. Only one room per admin is allowed.",
        403
      );
    const room = await Room.create({
      name,
      description,
      telegramChatId,
      createdBy: requireRole.user.id,
      superAdminId: admin.createdBy,
      members,
    });

    await User.updateMany(
      {
        _id: { $in: members },
      },
      { $addToSet: { rooms: room._id } }
    );
    res.status(201).json({ success: true, room });
  })
);
/* ------------------------------ GET MY ROOMS ------------------------------ */
router.get(
  "/",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const me = req.user;
    let filter = {};

    if (me.role === "admin") filter = { created: me.id };
    if (me.role === "user") filter = { members: me.id };
    if (me.rolo === "superadmin") filter = { superAdmin: me.id };

    const rooms = await Room.find(filter).lean();
    res.json({ success: true, count: rooms.length, rooms });
  })
);
/* -------------------------- ADD MEMBER TO ROOM -------------------------- */

router.post(
  "/:roomId/members",
  authMiddleware,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const { userId } = req.body;
    const { roomId } = req.params;
    const adminId = req.user._id;

    const [room, userToAdd] = await Promise.all([
      Room.findById(roomId),
      User.findById(userId),
    ]);

    if (!room) throw new AppError("Room not found", 404);
    if (!userToAdd) throw new AppError("User to add not found", 404);

    if (room.createdBy?.toString() !== adminId.toString()) {
      throw new AppError("Fobidden : You do not own this room ", 403);
    }

    await Room.findByIdAndUpdate(roomId, { $addToSet: { members: userId } });

    await User.findByIdAndUpdate(userId, { $addToSet: { rooms: roomId } });

    res.status(200).json({ success: true });
  })
);

module.exports = router;
