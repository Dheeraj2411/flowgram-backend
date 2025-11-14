const jwt = require("jsonwebtoken");
const User = require("../models/User");

// Import centralized error utilities
const { asyncHandler, AppError } = require("./errorHandler");

// --- Core Authentication Middleware ---

/**
 * Middleware to verify JWT token from cookie or Authorization header.
 * If valid, it attaches the user document (excluding password) to req.user.
 */
const authMiddleware = asyncHandler(async (req, res, next) => {
  let token;

  // 1. Check for token in cookie (preferred)
  if (req.cookies?.token) {
    token = req.cookies.token;
  }
  // 2. Check for token in Authorization header (Bearer scheme)
  else if (req.headers.authorization?.startsWith("Bearer ")) {
    token = req.headers.authorization.split(" ")[1];
  }

  if (!token) {
    // Use AppError for standardized 401 response
    throw new AppError("Unauthorized: No token provided.", 401);
  }

  try {
    // Decode the token using the secret key
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Fetch user data (excluding password)
    const user = await User.findById(decoded.id).select("-password");

    if (!user) {
      // Token was valid, but user no longer exists in DB
      throw new AppError("Authentication failed: User not found.", 401);
    }

    // Attach the user object to the request for subsequent middleware/controllers
    req.user = user;
    next();
  } catch (err) {
    // Handle token verification errors (expired, invalid signature, etc.)
    // Use a 401 status code for authentication failures
    throw new new AppError(
      "Authentication failed: Invalid or expired token.",
      401
    )();
  }
});

// --- Role-Based Access Control (RBAC) Middleware ---

/**
 * Middleware to restrict route access based on user role.
 * This MUST be used after authMiddleware has successfully attached req.user.
 * * @param {...string} roles - A list of required roles (e.g., 'admin', 'superadmin').
 * @returns {function} Express compatible middleware function.
 */
const requireRole =
  (...expectedRoles) =>
  (req, res, next) => {
    // Check if authMiddleware ran and req.user exists
    if (!req.user) {
      // This should not happen if routes are defined correctly, but serves as a failsafe
      throw new AppError("Access denied: Authentication missing.", 403);
    }

    // Check if the user's role is included in the list of allowed roles
    if (!expectedRoles.includes(req.user.role)) {
      // User is authenticated but lacks the necessary permission
      throw new AppError(
        "Forbidden: Access denied. Insufficient role permissions.",
        403
      );
    }

    // Role check passed
    next();
  };

module.exports = {
  authMiddleware,
  requireRole,
};
