
const env = require("./env");

const baseCookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax", // Provisional: finalize after choosing production domains.
};

const accessCookieOptions = {
  ...baseCookieOptions,
  path: "/",
  maxAge: 15 * 60 * 1000,
};

const refreshCookieOptions = {
  ...baseCookieOptions,
  path: "/api/v1/auth",
  maxAge: env.JWT_REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
};

// clearCookie must use matching cookie attributes, but not maxAge.
const clearAccessCookieOptions = {
  ...baseCookieOptions,
  path: "/",
};

const clearRefreshCookieOptions = {
  ...baseCookieOptions,
  path: "/api/v1/auth",
};

module.exports = {
  accessCookieOptions,
  refreshCookieOptions,
  clearAccessCookieOptions,
  clearRefreshCookieOptions,
};
