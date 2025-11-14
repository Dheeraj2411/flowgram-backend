// server.js

// --- 1. Configuration & Dependencies ---
require("dotenv").config(); // Load environment variables first

const http = require("http");
const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const mongoose = require("mongoose");

// Middleware & Utilities
const { initSocket } = require("./utils/socketHandler"); // Renamed utility file for consistency
const { attachTelegramListener } = require("./utils/telegramClient");
const { globalErrorHandler } = require("./middleware/errorHandler");

// Mongoose Models (needed for boot-up logic)
const User = require("./models/User");

// Routes
const authRoutes = require("./routes/auth");
const userRoutes = require("./routes/users");
const roomRoutes = require("./routes/rooms");
const messageRoutes = require("./routes/messages");

const PORT = process.env.PORT || 7777;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

/**
 * Establishes the connection to MongoDB.
 * @returns {Promise<void>}
 */
const connectDB = async () => {
  // Mongoose connection options are mostly deprecated; simple connect is best.
  await mongoose.connect(process.env.MONGO_URI);
};

// --- 2. Application Setup ---
const app = express();
const server = http.createServer(app);

// Initialize Socket.IO and attach the instance to the Express app (req.app.get('io'))
const io = initSocket(server);
app.set("io", io);

// --- 3. Middleware ---
app.use(express.json()); // Body parser for JSON
app.use(cookieParser()); // Cookie parser for JWT access
app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
  })
);

// --- 4. API Routes ---
// Group all routes under a versioned API path
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/rooms", roomRoutes);
app.use("/api/v1/messages", messageRoutes);

// --- 5. Global Error Handler (MUST be the last middleware) ---
app.use(globalErrorHandler);

// --- 6. Server Start & Bootstrapping Logic ---

/**
 * Connects to the database, initializes Telegram listeners for verified admins, and starts the HTTP server.
 */
const startServer = async () => {
  try {
    await connectDB();
    console.log("✅ DB connected");

    // Bootstrap Telegram Listeners for active admins
    // This ensures the system can immediately receive Telegram messages upon server restart.
    const admins = await User.find({
      role: "admin",
      telegramVerified: true,
      stringSession: { $exists: true, $ne: null },
    }).select("_id");

    console.log(
      `📡 Found ${admins.length} verified admin(s) to connect Telegram listeners...`
    );

    // Start listeners concurrently (without 'await' inside the loop)
    for (const a of admins) {
      attachTelegramListener(io, a._id).catch((err) => {
        console.error(
          `❌ Failed to attach listener for admin ${a._id} on boot:`,
          err.message
        );
      });
    }

    server.listen(PORT, () =>
      console.log(`🚀 Server listening on port ${PORT}`)
    );
  } catch (e) {
    console.error("❌ Server startup failed:", e.message);
    // Exit process if DB connection or essential setup fails
    process.exit(1);
  }
};

startServer();
