require("dotenv").config();

const express = require("express");
const cookieParser = require("cookie-parser");
const request = require("supertest");
const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const TransactionManager = require("../../infrastructure/database/TransactionManager");

const AuthRepository = require("../auth/auth.repository");
const AuthService = require("../auth/auth.service");
const AuthController = require("../auth/auth.controller");
const createAuthRoutes = require("../auth/auth.routes");

const OrganizationRepository = require("./organization.repository");
const OrganizationService = require("./organization.service");
const OrganizationController = require("./organization.controller");
const createOrganizationRoutes = require("./organization.routes");

const AuditRepository = require("../audit/audit.repository");
const createAuthenticate = require("../../shared/middleware/authenticate");
const { generateAccessToken } = require("../../shared/utils/token");
const errorHandler = require("../../shared/middleware/errorHandler");

describe("Settings HTTP integration", () => {
  let pool;
  let app;
  let auditRepository;
  let organizationService;

  let organizationId;
  let userId;
  let accessToken;

  beforeAll(() => {
    pool = createTestPool();

    const authRepository = new AuthRepository(pool);
    const organizationRepository = new OrganizationRepository(pool);
    auditRepository = new AuditRepository(pool);
    const transactionManager = new TransactionManager(pool);

    const authenticate = createAuthenticate(authRepository);

    const authService = new AuthService(
      authRepository,
      transactionManager,
      auditRepository,
    );

    const authController = new AuthController(authService);

    organizationService = new OrganizationService(
      organizationRepository,
      auditRepository,
      transactionManager,
    );

    const organizationController = new OrganizationController(
      organizationService,
    );

    app = express();
    app.use(express.json());
    app.use(cookieParser());

    app.use("/api/v1/auth", createAuthRoutes(authController, authenticate));

    app.use(
      "/api/v1/organizations",
      createOrganizationRoutes(organizationController, authenticate),
    );

    app.use(errorHandler);
  });

  beforeEach(async () => {
    const organization = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      [`Settings Test ${randomUUID()}`],
    );

    organizationId = organization.rows[0].id;

    const user = await pool.query(
      `INSERT INTO users (
        organization_id,
        name,
        email,
        password_hash,
        role,
        is_active
      )
      VALUES ($1, $2, $3, $4, $5, TRUE)
      RETURNING id, organization_id, role`,
      [
        organizationId,
        "Settings Test Owner",
        `owner-${randomUUID()}@test.local`,
        "test-password-hash",
        "owner",
      ],
    );

    userId = user.rows[0].id;
    accessToken = generateAccessToken(user.rows[0]);
  });

  afterEach(async () => {
    if (!organizationId) return;

    await pool.query(`DELETE FROM audit_logs WHERE organization_id = $1`, [
      organizationId,
    ]);

    await pool.query(`DELETE FROM users WHERE organization_id = $1`, [
      organizationId,
    ]);

    await pool.query(
      `DELETE FROM organization_receipt_counters
       WHERE organization_id = $1`,
      [organizationId],
    );

    await pool.query(`DELETE FROM organizations WHERE id = $1`, [
      organizationId,
    ]);

    organizationId = null;
    userId = null;
    accessToken = null;
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  async function createAdmin() {
    const result = await pool.query(
      `INSERT INTO users (
        organization_id,
        name,
        email,
        password_hash,
        role,
        is_active
      )
      VALUES ($1, $2, $3, $4, 'admin', TRUE)
      RETURNING id, organization_id, role`,
      [
        organizationId,
        "Settings Test Admin",
        `admin-${randomUUID()}@test.local`,
        "test-password-hash",
      ],
    );

    return generateAccessToken(result.rows[0]);
  }

  test("rejects organization requests without authentication", async () => {
    const response = await request(app).get("/api/v1/organizations/me");

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("AUTHENTICATION_REQUIRED");
  });

  test("returns organization settings for authenticated owner", async () => {
    const response = await request(app)
      .get("/api/v1/organizations/me")
      .set("Cookie", `accessToken=${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    expect(response.body.data.organization.id).toBe(organizationId);
    expect(response.body.data.organization.name).toMatch(/^Settings Test/);
    expect(response.body.data.organization.timezone).toBe("Asia/Kolkata");

    expect(response.body.data.organization.receipt_prefix).toBeDefined();
  });

  test("updates organization name and timezone and writes audit log", async () => {
    const response = await request(app)
      .patch("/api/v1/organizations/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({
        name: "Updated Coaching Academy",
        timezone: "Asia/Kolkata",
      });

    expect(response.status).toBe(200);

    expect(response.body.data.organization.name).toBe(
      "Updated Coaching Academy",
    );

    expect(response.body.data.organization.timezone).toBe("Asia/Kolkata");

    const audit = await pool.query(
      `SELECT action, entity_type, entity_id, details
       FROM audit_logs
       WHERE organization_id = $1
         AND actor_user_id = $2
       ORDER BY created_at DESC
       LIMIT 1`,
      [organizationId, userId],
    );

    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].action).toBe("organization.settings_updated");
    expect(audit.rows[0].entity_type).toBe("organization");
    expect(audit.rows[0].entity_id).toBe(organizationId);
  });

  test("prevents admin from updating organization settings", async () => {
    const adminToken = await createAdmin();

    const response = await request(app)
      .patch("/api/v1/organizations/me")
      .set("Cookie", `accessToken=${adminToken}`)
      .send({ name: "Unauthorized Update" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  test("rejects invalid timezone", async () => {
    const response = await request(app)
      .patch("/api/v1/organizations/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({ timezone: "Not/A_Real_Timezone" });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
  });

  test("does not allow receipt prefix or unknown fields to be updated", async () => {
    const response = await request(app)
      .patch("/api/v1/organizations/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({
        name: "Attempted Update",
        receipt_prefix: "FAKE",
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
  });

  test("does not allow organization ID to be supplied by the client", async () => {
    const response = await request(app)
      .patch("/api/v1/organizations/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({
        name: "Attempted Tenant Change",
        organizationId: randomUUID(),
      });

    expect(response.status).toBe(400);
  });

  test("updates authenticated user's own profile and writes audit log", async () => {
    const response = await request(app)
      .patch("/api/v1/auth/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({ name: "Updated Owner Name" });

    expect(response.status).toBe(200);
    expect(response.body.data.user.name).toBe("Updated Owner Name");

    expect(response.body.data.user.email).toMatch(/^owner-.*@test\.local$/);

    const audit = await pool.query(
      `SELECT action, entity_type, entity_id
       FROM audit_logs
       WHERE organization_id = $1
         AND actor_user_id = $2
         AND action = 'user.profile_updated'`,
      [organizationId, userId],
    );

    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].entity_type).toBe("user");
    expect(audit.rows[0].entity_id).toBe(userId);
  });

  test("rejects profile changes containing email or role", async () => {
    const response = await request(app)
      .patch("/api/v1/auth/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({
        name: "Updated Owner Name",
        role: "admin",
        email: "changed@example.com",
      });

    expect(response.status).toBe(400);
  });

  test("rolls back organization update when audit creation fails", async () => {
    const originalCreate = auditRepository.create;

    auditRepository.create = jest
      .fn()
      .mockRejectedValueOnce(new Error("Simulated audit failure"));

    try {
      const response = await request(app)
        .patch("/api/v1/organizations/me")
        .set("Cookie", `accessToken=${accessToken}`)
        .send({ name: "This Must Roll Back" });

      expect(response.status).toBe(500);

      const organization = await pool.query(
        `SELECT name FROM organizations WHERE id = $1`,
        [organizationId],
      );

      expect(organization.rows[0].name).toMatch(/^Settings Test/);
    } finally {
      auditRepository.create = originalCreate;
    }
  });

  test("returns updated profile on the next authenticated request", async () => {
    const updateResponse = await request(app)
      .patch("/api/v1/auth/me")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({ name: "Updated Owner Name" });

    expect(updateResponse.status).toBe(200);

    // Same JWT cookie: authentication fetches the current user from DB.
    const profileResponse = await request(app)
      .get("/api/v1/auth/me")
      .set("Cookie", `accessToken=${accessToken}`);

    expect(profileResponse.status).toBe(200);
    expect(profileResponse.body.data.user.name).toBe("Updated Owner Name");
  });

  test("rolls back profile update when audit creation fails", async () => {
    const originalCreate = auditRepository.create;

    auditRepository.create = jest
      .fn()
      .mockRejectedValueOnce(new Error("Simulated audit failure"));

    try {
      const response = await request(app)
        .patch("/api/v1/auth/me")
        .set("Cookie", `accessToken=${accessToken}`)
        .send({ name: "This Must Roll Back" });

      expect(response.status).toBe(500);

      const result = await pool.query(`SELECT name FROM users WHERE id = $1`, [
        userId,
      ]);

      expect(result.rows[0].name).toBe("Settings Test Owner");
    } finally {
      auditRepository.create = originalCreate;
    }
  });
});
