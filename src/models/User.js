const mongoose = require("mongoose");
const validator = require("validator");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const userSchema = new mongoose.Schema(
  {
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
      default: "", // Ensures it's always defined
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
      select: false, // Important: prevents password from being returned in queries by default
    },
    phone: {
      type: String,
      unique: true,
      sparse: true, // Allows multiple documents to have null/undefined phone
      validate: {
        // Example validator: basic phone number check
        validator: (v) =>
          v === undefined ||
          v === null ||
          validator.isMobilePhone(v, "any", { strictMode: false }),
        message: (props) => `${props.value} is not a valid phone number.`,
      },
    },
    role: {
      type: String,
      // 🚨 BUG FIX: Changed 'enim' to 'enum'
      enum: ["superadmin", "admin", "user"],
      default: "user",
      index: true,
    },
    // --- Hierarchy Fields (Multi-Tenant Logic) ---
    createdBy: {
      // Who registered this user (SuperAdmin registers Admin/User; Admin registers User)
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    adminId: {
      // Who manages this user (Only applies to 'user' role)
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      default: null,
    },
    // --- Telegram Fields ---
    telegramUserId: {
      type: String, // The user's unique TG ID (used by User/SuperAdmin to receive msgs)
      unique: true,
      sparse: true,
    },
    stringSession: {
      type: String, // Telegram session or bot token (only for 'admin' role)
      select: false, // Keep sensitive session data hidden
    },
    telegramVerified: {
      type: Boolean, // Flag indicating successful TG client connection
      default: false,
    },
    rooms: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Room",
      },
    ],
    status: {
      type: String,
      enum: ["pending", "active", "blocked"],
      default: "active",
    },
    photoURL: {
      type: String,
      default: "https://placehold.co/150x150/505050/ffffff?text=U",
    },
  },
  {
    timestamps: true,
    // Ensure virtuals are included when converting to JSON/Object
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ------------------------------------------------------------------
//                         Mongoose Hooks (PRE-SAVE)
// ------------------------------------------------------------------

userSchema.pre("save", async function (next) {
  const user = this;

  // 1. Password Hashing
  if (user.isModified("password")) {
    // Use 10 rounds for standard security
    user.password = await bcrypt.hash(user.password, 10);
  }

  // 2. Role-Based Validation (Ensures data integrity during creation/update)
  // 🚨 BUG FIX: Simplified and fixed the confusing logic in the original hooks.

  if (user.role === "user" && !user.adminId) {
    // Only enforce for creation (isNew) or if adminId is being cleared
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
  // Note: this.password requires `select: false` to be overridden in the query (e.g., .select('+password'))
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

// Example Virtual: Full Name (combines first and last name for convenience)
userSchema.virtual("fullName").get(function () {
  return `${this.firstName} ${this.lastName}`;
});

module.exports = mongoose.model("User", userSchema);
