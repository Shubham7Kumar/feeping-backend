
jest.mock("../../config/cookieOptions", () => ({
  accessCookieOptions: { httpOnly: true, path: "/", maxAge: 900000 },
  refreshCookieOptions: {
    httpOnly: true,
    path: "/api/v1/auth",
    maxAge: 2592000000,
  },
  clearAccessCookieOptions: { httpOnly: true, path: "/" },
  clearRefreshCookieOptions: {
    httpOnly: true,
    path: "/api/v1/auth",
  },
}));

const AuthController = require("./auth.controller");
const cookieOptions = require("../../config/cookieOptions");

describe("AuthController", () => {
  let authService;
  let controller;
  let req;
  let res;
  let next;

  beforeEach(() => {
    jest.clearAllMocks();

    authService = {
      register: jest.fn(),
      login: jest.fn(),
      refreshSession: jest.fn(),
      logout: jest.fn(),
      updateProfile: jest.fn(),
    };

    controller = new AuthController(authService);

    req = {
      validatedBody: {},
      cookies: {},
      user: { id: "user-123" },
    };

    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      cookie: jest.fn().mockReturnThis(),
      clearCookie: jest.fn().mockReturnThis(),
    };

    next = jest.fn();
  });

  test("login sets access and refresh cookies", async () => {
    const user = {
      id: "user-123",
      email: "rahul@example.com",
    };

    authService.login.mockResolvedValue({
      user,
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });

    await controller.login(req, res, next);

    expect(authService.login).toHaveBeenCalledWith(req.validatedBody);

    expect(res.cookie).toHaveBeenCalledWith(
      "accessToken",
      "access-token",
      cookieOptions.accessCookieOptions,
    );

    expect(res.cookie).toHaveBeenCalledWith(
      "refreshToken",
      "refresh-token",
      cookieOptions.refreshCookieOptions,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "Login successful",
      data: { user },
    });

    expect(next).not.toHaveBeenCalled();
  });

  test("refresh rotates both cookies", async () => {
    req.cookies.refreshToken = "old-refresh-token";

    authService.refreshSession.mockResolvedValue({
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token",
    });

    await controller.refresh(req, res, next);

    expect(authService.refreshSession).toHaveBeenCalledWith(
      "old-refresh-token",
    );

    expect(res.cookie).toHaveBeenCalledWith(
      "accessToken",
      "new-access-token",
      cookieOptions.accessCookieOptions,
    );

    expect(res.cookie).toHaveBeenCalledWith(
      "refreshToken",
      "new-refresh-token",
      cookieOptions.refreshCookieOptions,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(next).not.toHaveBeenCalled();
  });

  test("logout revokes session and clears both cookies", async () => {
    req.cookies.refreshToken = "refresh-token";

    await controller.logout(req, res, next);

    expect(authService.logout).toHaveBeenCalledWith("refresh-token");

    expect(res.clearCookie).toHaveBeenCalledWith(
      "accessToken",
      cookieOptions.clearAccessCookieOptions,
    );

    expect(res.clearCookie).toHaveBeenCalledWith(
      "refreshToken",
      cookieOptions.clearRefreshCookieOptions,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(next).not.toHaveBeenCalled();
  });

  test("logout without refresh cookie still clears both cookies", async () => {
    await controller.logout(req, res, next);

    expect(authService.logout).not.toHaveBeenCalled();
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(next).not.toHaveBeenCalled();
  });

  test("refresh forwards service errors to error middleware", async () => {
    req.cookies.refreshToken = "invalid-token";

    const error = new Error("Invalid refresh token");
    authService.refreshSession.mockRejectedValue(error);

    await controller.refresh(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.cookie).not.toHaveBeenCalled();
  });
});
