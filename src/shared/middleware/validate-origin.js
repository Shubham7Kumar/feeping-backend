
function createValidateOrigin(frontendUrl) {
  const allowedOrigin = new URL(frontendUrl).origin;

  return function validateOrigin(req, res, next) {
    const safeMethods = ["GET", "HEAD", "OPTIONS"];

    if (safeMethods.includes(req.method)) {
      return next();
    }

    const requestOrigin = req.get("Origin");

    if (!requestOrigin || requestOrigin !== allowedOrigin) {
      return res.status(403).json({
        success: false,
        message: "Request origin is not allowed",
        code: "ORIGIN_NOT_ALLOWED",
      });
    }

    return next();
  };
}

module.exports = createValidateOrigin;
