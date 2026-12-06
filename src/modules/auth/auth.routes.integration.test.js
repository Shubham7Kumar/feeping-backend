
const express = require("express");
const cookieParser = require("cookie-parser");
const request = require("supertest");

const AuthController = require("./auth.controller");
const createAuthRoutes = require("./auth.routes");
const createValidateOrigin = require("../../shared/middleware/validate-origin");
const errorHandler = require("../../shared/middleware/errorHandler");

const FRONTEND_URL = "https://feeping.example.com";

describe("Auth HTTP Origin integration", () => {
  let app;
  let authService;

  beforeEach(() => {
    authService = {
      register: jest.fn(),
      login: jest.fn(),
      refreshSession: jest.fn(),
      logout: jest.fn(),
      updateProfile: jest.fn(),
    };

    const authController = new AuthController(authService);

    app = express();

    app.use(express.json());
    app.use(cookieParser());
    app.use(createValidateOrigin(FRONTEND_URL));

    app.use(
      "/api/v1/auth",
      createAuthRoutes(authController, jest.fn()),
    );

    app.use(errorHandler);
  });

  describe("POST /api/v1/auth/refresh", () => {
    test("rejects requests without Origin", async () => {
      const response = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", "refreshToken=valid-refresh-token");

      expect(response.status).toBe(403);
      expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
      expect(authService.refreshSession).not.toHaveBeenCalled();
    });

    test("rejects requests from an untrusted Origin", async () => {
      const response = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", "https://malicious.example")
        .set("Cookie", "refreshToken=valid-refresh-token");

      expect(response.status).toBe(403);
      expect(authService.refreshSession).not.toHaveBeenCalled();
    });

    test("allows trusted Origin and refreshes the session", async () => {
      authService.refreshSession.mockResolvedValue({
        accessToken: "new-access-token",
        refreshToken: "new-refresh-token",
      });

      const response = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Origin", FRONTEND_URL)
        .set("Cookie", "refreshToken=old-refresh-token");

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      expect(authService.refreshSession).toHaveBeenCalledWith(
        "old-refresh-token",
      );

      expect(response.headers["set-cookie"]).toEqual(
        expect.arrayContaining([
          expect.stringContaining("accessToken=new-access-token"),
          expect.stringContaining("refreshToken=new-refresh-token"),
        ]),
      );
    });
  });

  describe("POST /api/v1/auth/logout", () => {
    test("rejects requests without Origin", async () => {
      const response = await request(app)
        .post("/api/v1/auth/logout")
        .set("Cookie", "refreshToken=valid-refresh-token");

      expect(response.status).toBe(403);
      expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
      expect(authService.logout).not.toHaveBeenCalled();
    });

    test("rejects requests from an untrusted Origin", async () => {
      const response = await request(app)
        .post("/api/v1/auth/logout")
        .set("Origin", "https://malicious.example")
        .set("Cookie", "refreshToken=valid-refresh-token");

      expect(response.status).toBe(403);
      expect(authService.logout).not.toHaveBeenCalled();
    });

    test("allows trusted Origin and revokes the refresh session", async () => {
      authService.logout.mockResolvedValue(undefined);

      const response = await request(app)
        .post("/api/v1/auth/logout")
        .set("Origin", FRONTEND_URL)
        .set("Cookie", "refreshToken=valid-refresh-token");

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      expect(authService.logout).toHaveBeenCalledWith(
        "valid-refresh-token",
      );

      expect(response.headers["set-cookie"]).toEqual(
        expect.arrayContaining([
          expect.stringContaining("accessToken=;"),
          expect.stringContaining("refreshToken=;"),
        ]),
      );
    });

    test("allows logout without a refresh cookie", async () => {
      const response = await request(app)
        .post("/api/v1/auth/logout")
        .set("Origin", FRONTEND_URL);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(authService.logout).not.toHaveBeenCalled();
    });
  });
});
