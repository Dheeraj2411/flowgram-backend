const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/User");
const { authMiddleware, requireRole } = require("../middleware/auth");
const { AppError, asyncHandler } = require("../middleware/errorHandler");

const router = express.Router();

// Helper to check if a user is managed by a specific admin
const isManagedBy = (targetUser, adminId) => {
  // Check if the target user's adminId matches the current adminId
  return (
    targetUser.adminId && targetUser.adminId.toString() === adminId.toString()
  );
};

/* ---------------------------------------------------------------------- */
/* ------------------------ 📚 GET USERS (CRUD - READ) ------------------------ */
/* ---------------------------------------------------------------------- */

// NOTE: This route handles both SuperAdmin (all users) and Admin (their users) queries.

router.get(
  "/",
  authMiddleware,
  requireRole("superadmin", "admin"),
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 10, search = "", role } = req.query;
    const skip = (Number(page) - 1) * Number(limit);
    const query = {};

    // 1. ROLE-BASED QUERY FILTER
    if (req.user.role === "admin") {
      // Admin can only see users they manage (where adminId = their ID)
      query.adminId = req.user._id;
    } else if (role) {
      // Superadmin can filter by any role
      query.role = role;
    }

    // 2. SEARCH FILTER (Applies to both roles' accessible users)
    if (search) {
      const searchRegex = new RegExp("^" + search, "i");
      query.$or = [
        { firstName: searchRegex },
        { lastName: searchRegex },
        { email: searchRegex },
      ].map((condition) => ({ ...condition, ...query })); // Merge base query with search condition
    }

    const [users, total] = await Promise.all([
      User.find(query)
        .select("-password")
        .populate("createdBy", "firstName lastName email") // Added population for context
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

/* ---------------------------------------------------------------------- */
/* ------------------------ 🧑‍💻 GET USERS BY ADMIN (DEPRECATED/MERGED) ------------------ */
/* ---------------------------------------------------------------------- */

// NOTE: The previous logic for '/by-admin/:adminId' is now fully merged into the GET '/' route.
// Superadmins can simply query for all users and filter by role or search.
// Admins automatically get filtered results in the GET '/' route.

/* ---------------------------------------------------------------------- */
/* ----------------------- ✍️ UPDATE USER ROLE (CRUD - UPDATE) ---------------------- */
/* ---------------------------------------------------------------------- */

router.put(
  "/:id/role",
  authMiddleware,
  requireRole("superadmin", "admin"),
  asyncHandler(async (req, res) => {
    const { role } = req.body;
    const { id } = req.params;
    const validRoles = ["user", "admin", "superadmin"];
    const userId = new mongoose.Types.ObjectId(id); // Ensure correct type comparison

    if (!validRoles.includes(role)) throw new AppError("Invalid role", 400);

    const user = await User.findById(userId);
    if (!user) throw new AppError("User not found", 404);

    const oldRole = user.role;

    // 1. GENERAL SECURITY CHECKS
    if (role === "superadmin" && req.user.role !== "superadmin") {
      throw new AppError(
        "Only a SuperAdmin can create/modify SuperAdmin roles.",
        403
      );
    }

    // 2. ADMIN-SPECIFIC SECURITY CHECKS
    if (req.user.role === "admin") {
      // Admin cannot promote a user to admin or superadmin
      if (["admin", "superadmin"].includes(role) && oldRole === "user") {
        throw new AppError(
          "Admins cannot promote users to admin/superadmin.",
          403
        );
      }
      // Admin can only modify *their own* users
      if (user.role !== "admin" && !isManagedBy(user, req.user._id)) {
        throw new AppError(
          "Forbidden: You can only modify your own users.",
          403
        );
      }
    }

    // 3. ROLE CHANGE LOGIC
    if (oldRole === "user" && role === "admin") {
      // PROMOTION: user → admin (Only SA can do this due to prior check)
      user.adminId = undefined; // Admins are root-level entities
      user.createdBy = req.user._id;
    } else if (oldRole === "admin" && role === "user") {
      // DEMOTION: admin → user (Only SA can do this due to prior check)
      user.adminId = req.user._id; // Assign the current SuperAdmin as the managing Admin
      user.createdBy = req.user._id; // Record who changed it
    }

    // Set the new role
    user.role = role;
    await user.save();

    res.json({
      success: true,
      message: `User role updated to ${role}`,
      user: {
        id: user._id,
        email: user.email,
        role: user.role, // Use user.role, not user object
        adminId: user.adminId,
      },
    });
  })
);

/* ---------------------------------------------------------------------- */
/* ------------------------- 🗑️ DELETE USER (CRUD - DELETE) ------------------------- */
/* ---------------------------------------------------------------------- */

router.delete(
  "/:id",
  authMiddleware,
  requireRole("superadmin", "admin"), // Allow admins to delete their users too
  asyncHandler(async (req, res) => {
    const userId = req.params.id;

    const user = await User.findById(userId);
    if (!user) throw new AppError("User not found", 404);

    // 1. GENERAL SECURITY CHECKS
    if (user.role === "superadmin") {
      throw new AppError("Cannot delete a superadmin account", 403);
    }
    if (user._id.toString() === req.user._id.toString()) {
      throw new AppError("You cannot delete your own account", 403);
    }

    // 2. ADMIN-SPECIFIC CHECKS
    if (req.user.role === "admin") {
      // Admin can only delete users they manage
      if (!isManagedBy(user, req.user._id)) {
        throw new AppError(
          "Forbidden: You can only delete your own users.",
          403
        );
      }
    }

    await User.findByIdAndDelete(userId);
    res.json({
      success: true,
      message: "User deleted successfully",
    });
  })
);

module.exports = router;
