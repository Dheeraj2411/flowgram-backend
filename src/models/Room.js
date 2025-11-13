const mongoose = require("mongoose");

const roomSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    description: String,

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true, //admin
    },
    superAdminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    }, //superadmin
    telegramChatId: {
      type: String,
      required: true, // group/user/chat ID used by admin's client
    },
    members: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User", // only users
      },
    ],
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },
  },
  {
    timestamps: true,
  }
);
// These indexes are good for performance, especially for filtering rooms
// based on who created them or who is a member.

roomSchema.index({ createdBy: 1 });
roomSchema.index({ superAdminId: 1 });
roomSchema.index({ members: 1 });

module.exports = mongoose.model("Room", roomSchema);
