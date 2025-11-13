// utils/socket.js
const { Server } = require("socket.io");
const Message = require("../models/Message");

function initSocket(server) {
  const io = new Server(server, {
    cors: { origin: "http://localhost:5173", credentials: true },
  });

  io.on("connection", (socket) => {
    console.log(`🔌 Connected: ${socket.id}`);

    socket.on("room:join", (roomId) => socket.join(String(roomId)));
    socket.on("room:leave", (roomId) => socket.leave(String(roomId)));

    // 📩 message send
    socket.on("message:send", async ({ roomId, text, sender }) => {
      const msg = await Message.create({
        roomId,
        sender: sender._id,
        senderType: "app",
        text,
        from: "web",
        status: "sent",
        syncedTo: ["web"],
        readBy: [sender._id],
      });
      io.to(String(roomId)).emit("message:new", {
        ...msg.toObject(),
        sender,
      });
    });

    // 👁 mark message read (per-user)
    socket.on("message:read", async ({ messageId, userId, roomId }) => {
      const updated = await Message.findByIdAndUpdate(
        messageId,
        { $addToSet: { readBy: userId }, $set: { status: "read" } },
        { new: true }
      );
      io.to(String(roomId)).emit("message:read:update", {
        messageId,
        userId,
        roomId,
      });
    });

    // 📝 typing
    socket.on("message:typing", ({ roomId, user }) => {
      socket.to(String(roomId)).emit("message:typing", { user });
    });
    socket.on("message:stop-typing", ({ roomId, user }) => {
      socket.to(String(roomId)).emit("message:stop-typing", { user });
    });

    socket.on("disconnect", () => console.log(`🔌 Disconnected: ${socket.id}`));
  });

  return io;
}

module.exports = { initSocket };
