const mongoose = require("mongoose");
const validator = require("validator");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const userSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: true,
      minlength: 3,
      maxlength: 30,
    },
    lastName: {
      type: String,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      validate: (v) => validator.isEmail(v),
    },
    password: {
      type: String,
      required: true,
      validate: (v) => validator.isStrongPassword(v),
    },
    phone: {
      type: String,
      unique: true,
      sparse: true,
      validate: (v) => validator.isMobilePhone,
    },
    role: {
      type: String,
      enim: ["superadmin", "admin", "user"],
      default: "user",
      index: true,
    },
    // NOTE: This hierarchy is the core of your multi-tenant logic.
    // A 'user' belongs to an 'admin'.
    // An 'admin' is created by a 'superadmin'.

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    //telegram
    telegramUserId: {
      type: String, // The user's unique TG ID
      unique: true,
      sparse: true,
    },
    StringSession: {
      type: String, // only for admins
    },
    telegramVerified: {
      type: Boolean, // only for admins
      default: true,
    },
    rooms: [{ type: mongoose.Schema.Types.ObjectId, ref: "Room" }],

    status: {
      type: String,
      enum: ["pending", "active", "blocked"],
      default: "active",
    },
    photoURL: {
      type: String,
      default:
        "https://cdn.pixabay.com/photo/2015/10/05/22/37/blank-profile-picture-973460_1280.png",
    },
  },
  {
    timestamps: true,
  }
);

userSchema.pre("save", async function (next) {
  const user = this;
  if (user.isModified("password")) {
    user.password = await bcrypt.hash(user.password, 10);
  }

  if (user.role === "admin" && !user.createdBy && !user.isNew) {
  }
  if (user.role === "user" && !user.adminId) {
    return next(new Error("User must be assigned to an admin"));
  }
  next();
});

userSchema.methods.comparePassword = function (plain) {
  return bcrypt.compare(plain, this.password);
};

userSchema.methods.getJWT = async function () {
  const user = this;
  const token = jwt.sign(
    { id: user._id, role: user.role },
    process.env.JWT_SECRET,
    {
      expiresIn: "7d",
    }
  );
  return token;
};

module.exports = mongoose.model("User", userSchema);
