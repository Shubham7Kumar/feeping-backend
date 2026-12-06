const express = require("express");

const validate = require("../../shared/middleware/validate");

const {
  registerSchema,
  loginSchema,
  updateProfileSchema,
} = require("./auth.validation");

function createAuthRoutes(
  authController,
  authenticate,
  { loginLimiter, registerLimiter, refreshLimiter } = {},
) {
  const router = express.Router();

  router.post(
    "/register",
    ...(registerLimiter ? [registerLimiter] : []),
    validate(registerSchema),
    authController.register,
  );

  router.post(
    "/login",
    ...(loginLimiter ? [loginLimiter] : []),
    validate(loginSchema),
    authController.login,
  );

  // Public route: authentication is performed using the refresh cookie.
  router.post(
    "/refresh",
    ...(refreshLimiter ? [refreshLimiter] : []),
    authController.refresh,
  );

  router.post("/logout", authController.logout);

  router.get("/me", authenticate, authController.me);

  router.patch(
    "/me",
    authenticate,
    validate(updateProfileSchema),
    authController.updateMe,
  );

  return router;
}

module.exports = createAuthRoutes;
