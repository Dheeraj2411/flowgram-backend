// server.js
require("dotenv").config(); // NOTE: Must be at the very top

const http = require("http");
const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const mongoose = require("mongoose"); // Need mongoose for 'connectDB'

// NOTE: connectDB function
// (You had this in your original prompt, but not in the files list)
const connectDB = () => {
  return mongoose.connect(process.env.MONGO_URI, {
    // useNewUrlParser: true, // No longer needed
    // useUnifiedTopology: true, // No longer needed
  });
};

const { initSocket } = require("./utils/socket");
const { attachTelegramListener } = require("./utils/telegramClient");
const { globalErrorHandler } = require("./middleware/errorHandler");

// Routes
const authRoutes = require("./routes/auth");
const userRoutes = require("./routes/users");
const roomRoutes = require("./routes/rooms");
const messageRoutes = require("./routes/messages");
const User = require("./models/User"); // Needed for boot-up listener

const app = express();
const server = http.createServer(app);

// NOTE: Init Socket.IO and attach to app instance
const io = initSocket(server);
app.set("io", io);

// Middleware
app.use(express.json());
app.use(cookieParser());
app.use(
  cors({
    origin: "http://localhost:5173", // Your frontend URL
    credentials: true,
  })
);

// API Routes
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/rooms", roomRoutes);
app.use("/api/v1/messages", messageRoutes);

// Global Error Handler
// NOTE: This MUST be the last middleware used.
app.use(globalErrorHandler);

const startServer = async () => {
  try {
    await connectDB();
    console.log("✅ DB connected");

    // Attach Telegram listeners for already-verified admins on boot
    const admins = await User.find({
      role: "admin",
      telegramVerified: true,
      stringSession: { $exists: true, $ne: null },
    }).select("_id");

    console.log(`Found ${admins.length} verified admins to connect...`);
    for (const a of admins) {
      // NOTE: Run in parallel without 'await' in the loop
      // to prevent a slow startup if one admin's login fails.
      attachTelegramListener(io, a._id).catch((err) => {
        console.error(
          `Failed to attach listener for admin ${a._id} on boot:`,
          err.message
        );
      });
    }

    const port = process.env.PORT || 7777;
    server.listen(port, () => console.log(`🚀 Server listening on :${port}`));
  } catch (e) {
    console.error("❌ Server startup failed:", e.message);
    process.exit(1);
  }
};

startServer();
