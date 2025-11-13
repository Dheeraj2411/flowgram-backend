// utils/telegramClient.js
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");
const { NewMessage, Raw } = require("telegram/events");
const { Api } = require("telegram");
const User = require("../models/User");
const Room = require("../models/Room");
const Message = require("../models/Message");
const { AppError } = require("../middleware/errorHandler");

const apiId = Number(process.env.TG_API_ID);
const apiHash = process.env.TG_API_HASH;

const adminClients = new Map(); // adminId -> { client, bot, started }

async function getAdminClient(adminId, botMode = false) {
  if (adminClients.has(adminId)) return adminClients.get(adminId).client;

  const admin = await User.findById(adminId);
  if (!admin || admin.role !== "admin" || !admin.stringSession) {
    throw new AppError("Admin not verified for Telegram", 400);
  }

  const session = botMode ? undefined : new StringSession(admin.stringSession);
  const client = new TelegramClient(
    session || new StringSession(""),
    apiId,
    apiHash,
    {
      connectionRetries: 5,
    }
  );

  try {
    if (botMode) {
      // Login as Bot
      await client.start({ botAuthToken: admin.stringSession });
    } else {
      await client.connect();
    }
  } catch (error) {
    console.error(
      `Failed to start Telegram client for admin ${adminId}:`,
      error.message
    );
    throw new AppError("Telegram login failed", 401);
  }

  adminClients.set(adminId, { client, bot: botMode, started: true });
  return client;
}

/**
 * Bridge incoming Telegram messages + read sync → Socket.IO
 */
async function attachTelegramListener(io, adminId, botMode = false) {
  let client;
  try {
    client = await getAdminClient(adminId, botMode);
  } catch (err) {
    console.error(`Could not attach Telegram for ${adminId}: ${err.message}`);
    return;
  }

  if (client._flowgram_attached) return;
  client._flowgram_attached = true;

  // 📨 Handle new messages
  client.addEventHandler(async (event) => {
    try {
      const msg = event.message;
      if (!msg || !msg.message) return;

      const chat = await msg.getChat();
      const chatId = String(chat?.id);
      const room = await Room.findOne({
        telegramChatId: chatId,
        createdBy: adminId,
      });
      if (!room) return;

      const senderId = String(msg.senderId?.value || msg.senderId);
      let sender = await User.findOne({ telegramUserId: senderId });
      if (!sender) sender = await User.findById(adminId);
      if (!sender) return;

      const saved = await Message.create({
        roomId: room._id,
        sender: sender._id,
        senderType: "telegram",
        text: msg.message,
        from: "telegram",
        status: "delivered",
        syncedTo: ["telegram", "web"],
        readBy: [sender._id],
      });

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

  // 👁 Handle read events
  client.addEventHandler(async (update) => {
    try {
      const u = update?.originalUpdate;
      if (
        u instanceof Api.UpdateReadHistoryInbox ||
        u instanceof Api.UpdateReadChannelInbox
      ) {
        const peerId = u.peer?.channelId || u.peer?.userId || u.peer?.chatId;
        if (!peerId) return;

        const chatId = String(peerId);
        const room = await Room.findOne({
          telegramChatId: chatId,
          createdBy: adminId,
        });
        if (!room) return;

        const admin = await User.findById(adminId);
        if (!admin) return;

        await Message.updateMany(
          { roomId: room._id, status: { $ne: "read" } },
          { $set: { status: "read" }, $addToSet: { readBy: admin._id } }
        );

        io.to(String(room._id)).emit("message:read:update", {
          roomId: room._id,
          userId: admin._id,
        });
      }
    } catch (e) {
      console.error("Telegram read sync error:", e.message);
    }
  }, new Raw({}));

  console.log(
    `✅ Telegram listener attached for ${
      botMode ? "bot" : "session"
    } admin: ${adminId}`
  );
}

async function sendTelegram(adminId, chatId, text) {
  const { client } = adminClients.get(adminId) || {};
  if (!client) throw new Error("Telegram client not active");
  await client.sendMessage(chatId, { message: text });
}

module.exports = { getAdminClient, attachTelegramListener, sendTelegram };
