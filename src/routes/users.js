const express = require("express");
const User = require("../models/User");
const { authMiddleware, requireRole } = require("../middleware/auth");
const { AppError, asyncHandler } = require("../middleware/errorHandler");

const router = express.Router();

/* --------------------------- GET ALL USERS --------------------------- */
// NOTE: Only superadmin can access this.
router.get(
  "/",
  authMiddleware,
  requireRole("superadmin"),
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 10, search = "", role } = req.query;
    const query = {};

    if (role) query.role = role;
    if (search) {
      const searchRegex = new RegExp("^" + search, "i");
      query.$or = [
        { firstName: searchRegex },
        { lastName: searchRegex },
        { email: searchRegex },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [users, total] = await Promise.all([
      User.find(query)
        .select("-password")
        .lean()
        .skip(skip)
        .limit(Number(limit)),
      User.countDocuments(query),
    ]);

    res.json({
      success: true,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit),
      users,
    });
  })
);
/* ------------------------ GET USERS BY ADMIN ------------------------ */
// NOTE: This route allows a superadmin to see users for a *specific* admin,
// or an admin to see *their own* users.

router.get(
  "/by-admin/:adminId",
  authMiddleware,
  requireRole("superadmin", "admin"),
  asyncHandler(async (req, res) => {
    const { adminId } = req.params;

    if (req.user.role === "admin" && req.user._id.toString() !== adminId) {
      throw new AppError("Forbidden:Cannot access other admin usres", 403);
    }

    const users = await User.find({ adminId }).select("-password").lean();

    res.json({
      success: true,
      count: users.length,
      users,
    });
  })
);

/* --------------------------- UPDATE USER ROLE --------------------------- */

router.put(
  "/:id/role",

  requireRole("superadmin", "admin"),
  authMiddleware,
  async (req, res) => {
    const { role } = req.body;
    const validRoles = ["user", "admin", "superadmin"];
    if (!validRoles.includes(role)) throw new AppError("Invalid role", 400);

    const user = await User.findById(req.params.id);
    if (!user) throw new AppError("User not found", 404);

    // 🔒 SECURITY: Prevents an admin from promoting a user to admin.
    const oldRole = user.role;
    if (req.user.role === "admin") {
      if (["admin", "superadmin"].includes(role)) {
        throw new AppError(
          "Admins cannot promote users to admin/superadmin",
          403
        );
      }
      // 🔒 SECURITY: Add check to ensure admin only modifies *their own* users
      if (user.adminId?.toString() !== req.user._id.toString()) {
        throw new AppError(
          "Forbidden :  You can only modify your own users",
          403
        );
      }
    }

    if (oldRole === "user" && role === "admin") {
      // user → admin
      user.adminId = null; // admins are not managed by another admin
      user.createdBy = req.user._id; // who promoted them (superadmin)
    }

    if (oldRole === "admin" && role === "user") {
      // admin → user
      user.adminId = req.user._id; // assign managing admin
      user.createdBy = req.user._id; // record who changed it
    }
    user.role = role;
    await user.save();

    res.json({
      success: true,
      message: `User role updated to ${role}`,
      user: {
        id: user._id,
        email: user.email,
        role: user,
      },
    });
  }
);

/* ----------------------------- DELETE USER ----------------------------- */

router.delete(
  "/:id",
  requireRole("superadmin"),
  authMiddleware,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) throw new AppError("User not found", 404);
    // 🔒 SECURITY: Good safeguards.

    if (user.role === "superadmin")
      throw new AppError("Cannot delete a superadmin account", 403);

    if (user._id.toString() === req.user._id.toString())
      throw new AppError("you cannot delete your own account", 403);

    await User.findByIdAndDelete(req.params.id);
    res.json({
      success: true,
      message: "User deleted Successfully",
    });
  })
);

module.exports = router;
