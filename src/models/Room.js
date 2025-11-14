const mongoose = require("mongoose");
const validator = require("validator");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const userSchema = new mongoose.Schema(
  {
    // --- Core Identification and Contact ---
    firstName: {
      type: String,
      required: [true, "First name is required"],
      trim: true,
      minlength: 3,
      maxlength: 30,
    },
    lastName: {
      type: String,
      trim: true,
      default: "",
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      validate: {
        validator: (v) => validator.isEmail(v),
        message: "Please enter a valid email address.",
      },
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [6, "Password must be at least 6 characters long"],
      select: false, // SECURITY: Prevents password from being returned in API responses by default.
    },
    phone: {
      type: String,
      unique: true,
      sparse: true,
      validate: {
        validator: (v) =>
          v === undefined ||
          v === null ||
          validator.isMobilePhone(v, "any", { strictMode: false }),
        message: (props) => `${props.value} is not a valid phone number.`,
      },
    },
    // --- Authorization and Status ---
    role: {
      type: String,
      enum: ["superadmin", "admin", "user"],
      default: "user",
      index: true,
    },
    status: {
      type: String,
      enum: ["pending", "active", "blocked"],
      default: "active",
    },

    // --- Hierarchy Fields (Multi-Tenant Logic) ---
    createdBy: {
      // Links the creator (SuperAdmin creates Admin; Admin/SuperAdmin creates User)
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    adminId: {
      // The Admin who manages this 'user' role account
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      default: null,
    },

    // --- Telegram Integration Fields ---
    telegramUserId: {
      // User's ID for receiving messages/notifications
      type: String,
      unique: true,
      sparse: true,
    },
    stringSession: {
      // Telegram session or bot token (Only for 'admin' role to send messages)
      type: String,
      select: false, // SECURITY: Keep session data hidden
    },
    telegramVerified: {
      type: Boolean,
      default: false,
    },

    // --- Chat Rooms ---
    rooms: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Room",
      },
    ],

    // --- Profile ---
    photoURL: {
      type: String,
      default: "https://placehold.co/150x150/505050/ffffff?text=U",
    },
  },
  {
    timestamps: true,
    // Configures Mongoose to include virtual fields in JSON/Object output
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ------------------------------------------------------------------
//                         Mongoose Hooks (PRE-SAVE)
// ------------------------------------------------------------------

userSchema.pre("save", async function (next) {
  const user = this;

  // 1. Password Hashing: Only hash if the password field is new or modified
  if (user.isModified("password")) {
    user.password = await bcrypt.hash(user.password, 10);
  }

  // 2. Role-Based Validation: Enforce 'user' role must be managed by an Admin
  if (user.role === "user" && !user.adminId) {
    if (user.isNew || user.isModified("adminId")) {
      return next(new Error("A 'user' role must be managed by an 'adminId'."));
    }
  }

  next();
});

// ------------------------------------------------------------------
//                             Schema Methods
// ------------------------------------------------------------------

/**
 * Method to compare a plain text password with the stored hash.
 */
userSchema.methods.comparePassword = async function (plainPassword) {
  return await bcrypt.compare(plainPassword, this.password);
};

/**
 * Method to generate a JSON Web Token (JWT).
 */
userSchema.methods.getJWT = function () {
  const token = jwt.sign(
    { id: this._id, role: this.role },
    process.env.JWT_SECRET,
    {
      expiresIn: "7d",
    }
  );
  return token;
};

// ------------------------------------------------------------------
//                             Virtuals
// ------------------------------------------------------------------

/**
 * Virtual field to combine first and last name for easy display.
 */
userSchema.virtual("fullName").get(function () {
  return `${this.firstName} ${this.lastName}`;
});

module.exports = mongoose.model("User", userSchema);
