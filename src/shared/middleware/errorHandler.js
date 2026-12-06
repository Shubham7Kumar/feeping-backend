
function errorHandler(err, req, res, next) {
  const rawStatusCode = err.statusCode;

  const statusCode =
    Number.isInteger(rawStatusCode) &&
    rawStatusCode >= 400 &&
    rawStatusCode <= 599
      ? rawStatusCode
      : 500;

  const isOperationalClientError =
    err.isOperational === true &&
    statusCode >= 400 &&
    statusCode < 500;

  if (!isOperationalClientError) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message: isOperationalClientError
      ? err.message
      : "Internal server error",
    code: isOperationalClientError
      ? err.code || "APPLICATION_ERROR"
      : "INTERNAL_ERROR",
  });
}

module.exports = errorHandler;
