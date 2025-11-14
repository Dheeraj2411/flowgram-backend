const mongoose = require("mongoose");

const roomSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Room name is required."],
      trim: true,
      minlength: 3,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    telegramChatId: {
      // Unique ID of the corresponding Telegram group/channel
      type: String,
      required: [
        true,
        "Telegram chat ID is required for room synchronization.",
      ],
      unique: true,
    },
    // --- Room Ownership/Hierarchy ---
    createdBy: {
      // The Admin who created and manages this room
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true, // A room must have an owner
      index: true,
    },
    superAdminId: {
      // The SuperAdmin overseeing the 'createdBy' Admin (for hierarchy filtering)
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    // --- Members ---
    members: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },
  {
    timestamps: true,
    // Ensure virtuals are included when converting to JSON/Object
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Index for efficient lookup based on the Admin creator or Telegram ID
roomSchema.index({ createdBy: 1, telegramChatId: 1 });

module.exports = mongoose.model("Room", roomSchema);
