const jwt = require("jsonwebtoken");
const User = require("../models/User");

const { asyncHandler, AppError } = require("./errorHandler");

// ✅ Auth Middleware — verifies JWT from cookie or header

const authMiddleware = asyncHandler(async (req, res, next) => {
  let token;

  if (req.cookies?.token) token = req.cookies.token;
  else if (req.headers.authorization?.startsWith("Bearer "))
    token = req.headers.authorization.split(" ")[1];
  if (!token) throw new AppError("Unauthorized : No token provided", 401);

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // NOTE: Caching this 'user' object on req.user is a best practice.
    // It avoids re-fetching the user in every subsequent protected route.
    const user = await User.findById(decoded.id).select("-password");
    if (!user) throw new AppError("User not found ", 401);
    req.user = user;
    next();
  } catch (err) {
    throw new AppError("Invalid or expired token", 402);
  }
});

// Role-based Access Middleware

const requireRole =
  (...roles) =>
  (req, res, next) => {
    // NOTE: This relies on authMiddleware running first to set req.user
    if (!req.user || !roles.includes(req.user.role)) {
      throw new AppError("Forbidden : Access denied", 403);
    }
    next();
  };

module.exports = {
  authMiddleware,
  requireRole,
};
