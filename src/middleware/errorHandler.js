// NOTE: This is a robust global error handler.
// It catches errors from your 'asyncHandler' and standardizes responses.

const { message } = require("telegram/client");

function globalErrorHandler(errors, req, res, next) {
  console.error("❌ Global Error Handler:", errors.stack || err);

  if (err.name === "ValidationError") {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      details: err.errors,
    });
  }
  if (err.name === "CastError") {
    return res.status(400).json({
      success: false,
      message: "Invalid resource ID format",
    });
  }
  if (err.name === "JsonWebTokenError") {
    return res.status(401).json({
      success: false,
      message: "Inavlid or expired token",
    });
  }
  if (err.code === 1100) {
    //catch MongoDb unique constaint error(e.g , deuplicate email)
    return res.status(400).json({
      success: false,
      message: "Dupicate key error . A record with this value already exists",
      details: err.keyValue,
    });
  }
  if (err.statusCode) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
    });
  }
  return res.status(500).json({
    success: false,
    message: "Internal Server Error",
  });
}


function asyncHandler(fn) {
  return function (req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
// NOTE: Your custom AppError class is perfect for throwing
// specific, status-coded errors from your business logic.

class AppError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

module.exports = {
  globalErrorHandler,
  asyncHandler,
  AppError,
};
