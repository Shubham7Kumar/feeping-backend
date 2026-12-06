const express = require("express");
const request = require("supertest");

function loadFreshLimiters() {
  let limiters;

  jest.isolateModules(() => {
    limiters = require("./auth-rate-limiters");
  });

  return limiters;
}

describe("Authentication rate limiters", () => {
  test("login blocks the 11th unsuccessful attempt", async () => {
    const { loginLimiter } = loadFreshLimiters();
    const app = express();

    app.post("/login", loginLimiter, (req, res) => {
      res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    });

    for (let i = 0; i < 10; i++) {
      await request(app).post("/login").expect(401);
    }

    const response = await request(app).post("/login");

    expect(response.status).toBe(429);
    expect(response.body.code).toBe("LOGIN_RATE_LIMITED");
    expect(response.headers["ratelimit-policy"]).toBeDefined();
  });

  test("successful login attempts are skipped from the limit", async () => {
    const { loginLimiter } = loadFreshLimiters();
    const app = express();

    app.post("/login", loginLimiter, (req, res) => {
      res.status(200).json({
        success: true,
      });
    });

    for (let i = 0; i < 12; i++) {
      await request(app).post("/login").expect(200);
    }
  });

  test("registration blocks the 6th attempt", async () => {
    const { registerLimiter } = loadFreshLimiters();
    const app = express();

    app.post("/register", registerLimiter, (req, res) => {
      res.status(201).json({
        success: true,
      });
    });

    for (let i = 0; i < 5; i++) {
      await request(app).post("/register").expect(201);
    }

    const response = await request(app).post("/register");

    expect(response.status).toBe(429);
    expect(response.body.code).toBe("REGISTER_RATE_LIMITED");
    expect(response.headers["ratelimit-policy"]).toBeDefined();
  });

  test("refresh blocks the 31st request", async () => {
    const { refreshLimiter } = loadFreshLimiters();
    const app = express();

    app.post("/refresh", refreshLimiter, (req, res) => {
      res.status(200).json({
        success: true,
      });
    });

    for (let i = 0; i < 30; i++) {
      await request(app).post("/refresh").expect(200);
    }

    const response = await request(app).post("/refresh");

    expect(response.status).toBe(429);
    expect(response.body.code).toBe("REFRESH_RATE_LIMITED");
    expect(response.headers["ratelimit-policy"]).toBeDefined();
  });
});
