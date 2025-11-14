const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    // --- Relationships ---
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
      required: [true, "Room ID is required."],
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Sender ID is required."],
      index: true,
    },

    // --- Content ---
    senderType: {
      type: String,
      // 'app' = message sent from the web application UI
      // 'telegram' = message forwarded from a Telegram client/bot
      enum: ["app", "telegram"],
      default: "app",
    },
    text: {
      type: String,
      trim: true,
      default: null,
    },
    file: {
      // URL to the uploaded media file (handled by Multer/S3)
      type: String,
      default: null,
    },

    // --- Tracking ---
    from: {
      // Where the message originated (web interface or Telegram)
      type: String,
      enum: ["web", "telegram"],
      required: [true, "Source platform is required."],
    },
    status: {
      // Status of the message delivery
      type: String,
      enum: ["sent", "delivered", "read"],
      default: "sent",
    },
    syncedTo: [
      {
        // List of platforms the message has been successfully pushed to
        type: String,
        enum: ["web", "telegram"],
      },
    ],
  },
  {
    timestamps: true, // Adds createdAt and updatedAt fields
  }
);

// ------------------------------------------------------------------
//                         Mongoose Hooks
// ------------------------------------------------------------------

// Custom validator to ensure every message has content (either text or file)
messageSchema.pre("validate", function (next) {
  if (!this.text && !this.file) {
    return next(new Error("A message must contain either 'text' or a 'file'."));
  }
  // Removed the redundant and confusing pre('save') hook for 'syncedTo'
  // This logic should be handled explicitly in the creation route.
  next();
});

// ------------------------------------------------------------------
//                         Mongoose Indexes
// ------------------------------------------------------------------

// Index for fast retrieval of all messages in a room, sorted by newest first
messageSchema.index({ roomId: 1, createdAt: -1 });

// Index for quickly looking up messages sent by a specific user
messageSchema.index({ sender: 1 });

module.exports = mongoose.model("Message", messageSchema);
