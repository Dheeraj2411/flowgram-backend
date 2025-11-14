const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");
const { NewMessage, Raw } = require("telegram/events");
const { Api } = require("telegram");
const User = require("../models/User");
const Room = require("../models/Room");
const Message = require("../models/Message");
const { AppError } = require("../middleware/errorHandler");

// --- Configuration ---
const apiId = Number(process.env.TG_API_ID);
const apiHash = process.env.TG_API_HASH;

// Global cache for active Telegram clients (adminId -> { client, bot, started })
// This prevents restarting the client on every request.
const adminClients = new Map();

// --- Core Client Management ---

/**
 * Retrieves an active Telegram client for a given admin, or initializes a new one.
 * @param {mongoose.Types.ObjectId} adminId - The ID of the admin user.
 * @param {boolean} [botMode=false] - True if logging in as a bot using a token.
 * @returns {TelegramClient} The connected Telegram client instance.
 * @throws {AppError} If admin is not verified or login fails.
 */
async function getAdminClient(adminId, botMode = false) {
  // 1. Check Cache
  const cached = adminClients.get(adminId);
  if (cached && cached.started) return cached.client;

  // 2. Fetch Admin Data
  const admin = await User.findById(adminId).select("role stringSession");
  if (!admin || admin.role !== "admin" || !admin.stringSession) {
    throw new AppError("Admin not verified for Telegram.", 400);
  }

  // 3. Setup Session
  // Use StringSession for user accounts, or empty session for bot tokens
  const session = botMode ? undefined : new StringSession(admin.stringSession);
  const client = new TelegramClient(
    session || new StringSession(""),
    apiId,
    apiHash,
    { connectionRetries: 5 }
  );

  // 4. Connect/Start Client
  try {
    if (botMode) {
      await client.start({ botAuthToken: admin.stringSession });
    } else {
      await client.connect(); // For user sessions
    }
  } catch (error) {
    console.error(
      `Failed to start Telegram client for admin ${adminId}:`,
      error.message
    );
    throw new AppError("Telegram login failed (check credentials/token).", 401);
  }

  // 5. Update Cache
  adminClients.set(adminId, { client, bot: botMode, started: true });
  return client;
}

// --- Listener and Bridge Functions ---

/**
 * Processes incoming Telegram messages (from users/groups) and broadcasts them to Socket.IO clients.
 * @param {TelegramClient} client - The active Telegram client.
 * @param {object} io - The Socket.IO server instance.
 * @param {mongoose.Types.ObjectId} adminId - The ID of the admin owning this client/listener.
 */
function setupMessageHandler(client, io, adminId) {
  client.addEventHandler(async (event) => {
    try {
      const msg = event.message;
      if (!msg || !msg.message) return; // Ignore non-text messages for now

      const chat = await msg.getChat();
      const telegramChatId = String(chat?.id);

      // Find the room linked to this Telegram chat ID and owned by this admin
      const room = await Room.findOne({
        telegramChatId: telegramChatId,
        createdBy: adminId,
      }).lean();
      if (!room) return;

      // 1. Identify Sender
      const senderTgId = String(msg.senderId?.value || msg.senderId);
      // Try to find a system user matching the TG sender ID
      let sender = await User.findOne({ telegramUserId: senderTgId });

      // If sender is not a system user, assume it's the admin themselves
      if (!sender) sender = await User.findById(adminId);
      if (!sender) return;

      // 2. Save Message to Database
      const saved = await Message.create({
        roomId: room._id,
        sender: sender._id,
        senderType: "telegram",
        text: msg.message,
        from: "telegram",
        status: "delivered",
        syncedTo: ["telegram", "web"],
      });

      // 3. Broadcast to Web Clients
      const senderPayload = {
        _id: sender._id,
        firstName: sender.firstName,
        lastName: sender.lastName,
        role: sender.role,
      };

      io.to(String(room._id)).emit("message:new", {
        _id: saved._id,
        roomId: room._id,
        text: saved.text,
        from: "telegram",
        createdAt: saved.createdAt,
        sender: senderPayload,
      });
    } catch (err) {
      console.error("Telegram message handler error:", err.message);
    }
  }, new NewMessage({}));
}

/**
 * Processes incoming Telegram read/seen events and broadcasts updates to Socket.IO clients.
 * @param {TelegramClient} client - The active Telegram client.
 * @param {object} io - The Socket.IO server instance.
 * @param {mongoose.Types.ObjectId} adminId - The ID of the admin owning this client/listener.
 */
function setupReadEventHandler(client, io, adminId) {
  client.addEventHandler(async (update) => {
    try {
      const u = update?.originalUpdate;

      // Filter for relevant update types (inbox history read)
      if (
        u instanceof Api.UpdateReadHistoryInbox ||
        u instanceof Api.UpdateReadChannelInbox
      ) {
        const peerId = u.peer?.channelId || u.peer?.userId || u.peer?.chatId;
        if (!peerId) return;

        const telegramChatId = String(peerId);
        const room = await Room.findOne({
          telegramChatId: telegramChatId,
          createdBy: adminId,
        }).lean();
        if (!room) return;

        // Mark messages in the DB as read by the admin who owns the client
        await Message.updateMany(
          {
            roomId: room._id,
            status: { $ne: "read" }, // Only update unread messages
            sender: { $ne: adminId }, // Only mark messages SENT by others as read by admin
          },
          { $set: { status: "read" }, $addToSet: { readBy: adminId } }
        );

        // Broadcast the update to the web clients
        io.to(String(room._id)).emit("message:read:update", {
          roomId: room._id,
          userId: adminId,
          // Note: Read count update logic is too complex to include here
        });
      }
    } catch (e) {
      console.error("Telegram read sync error:", e.message);
    }
  }, new Raw({}));
}

// --- Main Exported Functions ---

/**
 * Connects or re-uses the Telegram client and sets up the listeners.
 * @param {object} io - The Socket.IO server instance.
 * @param {mongoose.Types.ObjectId} adminId - The ID of the admin.
 * @param {boolean} [botMode=false] - True if operating as a bot.
 */
async function attachTelegramListener(io, adminId, botMode = false) {
  let client;
  try {
    client = await getAdminClient(adminId, botMode);
  } catch (err) {
    console.error(
      `Could not initialize/attach Telegram for ${adminId}: ${err.message}`
    );
    return;
  }

  // Prevent attaching listeners multiple times to the same client instance
  if (client._flowgram_attached) return;
  client._flowgram_attached = true;

  // Set up handlers
  setupMessageHandler(client, io, adminId);
  setupReadEventHandler(client, io, adminId);

  console.log(
    `✅ Telegram listener attached for ${
      botMode ? "bot" : "session"
    } admin: ${adminId}`
  );
}

/**
 * Sends a message to a specific Telegram chat ID using the admin's client.
 * @param {mongoose.Types.ObjectId} adminId - The ID of the admin owning the client.
 * @param {string} chatId - The target Telegram chat ID (group/channel).
 * @param {string} text - The message text.
 * @throws {Error} If client is not active.
 */
async function sendTelegram(adminId, chatId, text) {
  const cached = adminClients.get(adminId);
  if (!cached || !cached.client) {
    // Attempt to initialize the client if it's not active
    await getAdminClient(adminId, cached?.bot);
  }

  const { client } = adminClients.get(adminId) || {};
  if (!client) throw new Error("Telegram client is not active for this admin.");

  await client.sendMessage(chatId, { message: text });
}

module.exports = { attachTelegramListener, sendTelegram, getAdminClient };
