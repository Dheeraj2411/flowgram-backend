const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
      required: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    senderType: {
      type: String,
      enum: ["app", "telegram"],
      default: "app",
    },
    text: {
      type: String,
      trim: true,
    },
    file: {
      type: String,
    },
    from: {
      type: String,
      enum: ["web", "telegram"],
      required: true,
    },
    status: {
      type: String,
      enum: ["sent", "delivered", "read"],
      default: "sent",
    },
    syncedTo: [{ type: String, enum: ["web", "telegram"] }],
  },
  {
    timestamps: true,
  }
);

messageSchema.index({ roomId: 1, createdAt: -1 });
messageSchema.index({ sender: 1 });

messageSchema.pre("save", async function (next) {
  if (!this.syncedTo?.includes(this.from)) {
    this.syncedTo = [...(this.syncedTo || [], this.from)];
  }
  next();
});

module.exports = mongoose.model("Message", messageSchema);
