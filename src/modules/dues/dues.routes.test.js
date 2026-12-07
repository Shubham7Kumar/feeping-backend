const express = require("express");
const request = require("supertest");

const createDuesRoutes = require("./dues.routes");
const DuesController = require("./dues.controller");

describe("Dues routes", () => {
  let app;
  let duesService;

  beforeEach(() => {
    duesService = {
      getDues: jest.fn().mockResolvedValue({
        summary: {
          total_count: 1,
          total_outstanding: "1000.00",
        },
        dues: [],
        pagination: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 0,
        },
      }),
    };

    const duesController = new DuesController(duesService);

    const authenticate = (req, res, next) => {
      const role = req.headers["x-test-role"];

      if (!role) {
        return next();
      }

      req.user = {
        id: "user-123",
        organizationId: "org-authenticated",
        role,
      };

      next();
    };

    app = express();
    app.use(
      "/api/v1/dues",
      createDuesRoutes(duesController, authenticate),
    );

    app.use((error, req, res, next) => {
      res.status(error.statusCode || 500).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    });
  });

  test("rejects unauthenticated requests", async () => {
    const response = await request(app)
      .get("/api/v1/dues");

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("AUTHENTICATION_REQUIRED");
    expect(duesService.getDues).not.toHaveBeenCalled();
  });

  test("rejects users without owner or admin role", async () => {
    const response = await request(app)
      .get("/api/v1/dues")
      .set("x-test-role", "student");

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(duesService.getDues).not.toHaveBeenCalled();
  });

  test.each(["owner", "admin"])(
    "allows %s to access dues",
    async (role) => {
      const response = await request(app)
        .get("/api/v1/dues?page=1&limit=20&status=all")
        .set("x-test-role", role);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      expect(duesService.getDues).toHaveBeenCalledWith(
        "org-authenticated",
        {
          page: 1,
          limit: 20,
          status: "all",
        },
      );
    },
  );

  test("rejects invalid query parameters", async () => {
    const response = await request(app)
      .get("/api/v1/dues?page=0")
      .set("x-test-role", "owner");

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
    expect(duesService.getDues).not.toHaveBeenCalled();
  });

  test("uses authenticated organization instead of query organization", async () => {
    const response = await request(app)
      .get("/api/v1/dues?organizationId=another-org")
      .set("x-test-role", "owner");

    expect(response.status).toBe(400);
    expect(duesService.getDues).not.toHaveBeenCalled();
  });
});
