const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const Message = require("../models/Message");
const User = require("../models/User"); // Required for authentication

/**
 * Utility function to wrap Mongoose operations inside socket listeners with error handling.
 * @param {function} fn - The async function to execute.
 */
const safeExecute = async (fn) => {
  try {
    await fn();
  } catch (error) {
    // Log the error but prevent the server from crashing
    console.error("Socket operation error:", error);
  }
};

function initSocket(server) {
  const io = new Server(server, {
    cors: {
      origin: "http://localhost:5173", // Restrict to your frontend origin
      credentials: true,
    },
  });

  // --- 🔑 Socket.IO Authentication Middleware (CRITICAL FIX) ---
  // Verifies the JWT token from the handshake before allowing connection.
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;

    if (!token) {
      return next(new Error("Authentication failed: No token provided."));
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      // Fetch the user and attach them to the socket object
      const user = await User.findById(decoded.id).select("-password");
      if (!user) {
        return next(new Error("Authentication failed: User not found."));
      }

      // Attach clean user data to the socket object
      socket.user = {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        // Include other necessary user fields
      };
      next();
    } catch (err) {
      return next(new Error("Authentication failed: Invalid token."));
    }
  });
  // --- End Authentication Middleware ---

  io.on("connection", (socket) => {
    console.log(`🔌 Connected: ${socket.user.firstName} (${socket.id})`);

    // Convenience function for Room ID casting
    const getRoomId = (id) => String(id);

    /* -------------------------- Room Management --------------------------- */

    socket.on("room:join", (roomId) => socket.join(getRoomId(roomId)));
    socket.on("room:leave", (roomId) => socket.leave(getRoomId(roomId)));

    /* --------------------------- 📩 Message Send --------------------------- */

    socket.on("message:send", (data) =>
      safeExecute(async () => {
        const { roomId, text } = data;
        const user = socket.user; // Sender verified via authentication

        if (!roomId || !text) return;

        // 1. Save to Database
        const msg = await Message.create({
          roomId,
          sender: user._id,
          senderType: "app",
          text,
          from: "web",
          status: "sent",
          syncedTo: ["web"],
        });

        // NOTE: ReadBy logic is tricky in real-time. Typically, only the sender reads it immediately.
        // We set status to 'sent' and rely on the frontend to update read status immediately.

        // 2. Prepare Payload (use attached user data for sender details)
        const messagePayload = {
          ...msg.toObject(),
          sender: user, // Clean, authenticated user data
          // Override status to be explicit
          status: "sent",
        };

        // 3. Broadcast to Room (excluding sender)
        io.to(getRoomId(roomId)).emit("message:new", messagePayload);

        // 💡 Optional: Emit back to the sender for confirmation/syncing
        socket.emit("message:sent:confirm", messagePayload);
      })
    );

    /* ------------------------ 👁 Mark Message Read ------------------------- */

    socket.on("message:read", (data) =>
      safeExecute(async () => {
        const { messageId, roomId } = data;
        const userId = socket.user._id;

        const updated = await Message.findByIdAndUpdate(
          messageId,
          { $addToSet: { readBy: userId } },
          { new: true }
        );

        // Optional: If 'readBy' array length matches room member count, set status to 'read'
        // NOTE: This requires fetching Room members, skipped here for simplicity.

        // Broadcast the read event to update other users' UIs
        io.to(getRoomId(roomId)).emit("message:read:update", {
          messageId,
          userId,
          roomId,
          readCount: updated.readBy.length,
        });
      })
    );

    /* -------------------------- 📝 Typing Indicators -------------------------- */

    // Broadcast 'typing' to everyone in the room *except* the sender
    socket.on("message:typing", (roomId) => {
      socket
        .to(getRoomId(roomId))
        .emit("message:typing", { user: socket.user });
    });

    // Broadcast 'stop-typing' to everyone in the room *except* the sender
    socket.on("message:stop-typing", (roomId) => {
      socket
        .to(getRoomId(roomId))
        .emit("message:stop-typing", { user: socket.user });
    });

    /* -------------------------- Disconnection --------------------------- */

    socket.on("disconnect", () => {
      console.log(`🔌 Disconnected: ${socket.user.firstName} (${socket.id})`);
    });
  });

  return io;
}

module.exports = { initSocket };
