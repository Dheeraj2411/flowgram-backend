/**
 * Custom error class for API errors.
 * This class allows us to throw errors with a specific HTTP status code,
 * making it easy for the global error handler to return the correct response.
 */
class AppError extends Error {
  /**
   * @param {string} message - The error message to be displayed to the client.
   * @param {number} statusCode - The HTTP status code (e.g., 400, 401, 403, 404).
   */
  constructor(message, statusCode) {
    // Call parent Error constructor
    super(message);
    this.statusCode = statusCode;

    // This line is essential for capturing the stack trace correctly
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Higher-order function to wrap Express async route handlers.
 * It catches any errors (including promises rejected inside the handler)
 * and automatically forwards them to the Express error handling middleware (`next`).
 * This prevents the need for repetitive try...catch blocks in every async controller.
 * * @param {function} fn - The asynchronous Express route handler function (req, res, next).
 * @returns {function} An Express compatible middleware function.
 */
const asyncHandler = (fn) => (req, res, next) => {
  // Promise.resolve ensures the result of fn() is always a promise,
  // and .catch(next) forwards any error to the next middleware (the global error handler).
  Promise.resolve(fn(req, res, next)).catch(next);
};

/**
 * The final, global error handling middleware for Express.
 * Express recognizes this function signature (four arguments) as the error handler.
 * It standardizes the response format for all errors, whether they are
 * controlled AppErrors or unexpected server errors.
 * * @param {object} err - The error object passed from `next(err)`.
 * @param {object} req - Express request object.
 * @param {object} res - Express response object.
 * @param {function} next - Express next function (unused here, but required).
 */
const globalErrorHandler = (err, req, res, next) => {
  // Log the full error to the console for debugging (optional, but recommended)
  console.error(`[${new Date().toISOString()}] Error: ${err.message}`, err);

  // Set status code: default to 500 (Internal Server Error) if not specified
  const statusCode = err.statusCode || 500;

  // Set message: default to generic Server Error if the error is sensitive or unknown
  const message = err.message || "Internal Server Error";

  // Send the standardized JSON response
  res.status(statusCode).json({
    success: false,
    message: message,
    // Optionally include stack trace in development mode for debugging
    ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
  });
};

module.exports = { AppError, asyncHandler, globalErrorHandler };
