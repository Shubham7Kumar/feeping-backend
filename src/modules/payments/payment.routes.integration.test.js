require("dotenv").config();

const express = require("express");
const cookieParser = require("cookie-parser");
const request = require("supertest");
const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const TransactionManager = require("../../infrastructure/database/TransactionManager");

const PaymentRepository = require("./payment.repository");
const PaymentService = require("./payment.service");
const PaymentController = require("./payment.controller");
const createPaymentRoutes = require("./payment.routes");

const AuthRepository = require("../auth/auth.repository");
const AuditRepository = require("../audit/audit.repository");
const ConsentRepository = require("../notifications/consent.repository");
const StudentRepository = require("../students/student.repository");

const createAuthenticate = require("../../shared/middleware/authenticate");
const { generateAccessToken } = require("../../shared/utils/token");
const errorHandler = require("../../shared/middleware/errorHandler");

describe("Payment HTTP integration", () => {
  let pool;
  let app;
  let paymentService;
  let studentRepository;

  let organizationId;
  let userId;
  let accessToken;
  let studentId;
  let invoiceId;

  beforeAll(() => {
    pool = createTestPool();

    // Real application dependencies, connected to test PostgreSQL.
    const authRepository = new AuthRepository(pool);
    const paymentRepository = new PaymentRepository(pool);
    studentRepository = new StudentRepository(pool);

    paymentService = new PaymentService(
      paymentRepository,
      new AuditRepository(),
      new ConsentRepository(),
      studentRepository,
      new TransactionManager(pool),
    );

    const paymentController = new PaymentController(paymentService);
    const authenticate = createAuthenticate(authRepository);

    // Isolated Express app. Does not import production app.js.
    app = express();

    app.use(express.json());
    app.use(cookieParser());

    app.use(
      "/api/v1/payments",
      createPaymentRoutes(paymentController, authenticate),
    );

    app.use(errorHandler);
  });

  beforeEach(async () => {
    const organization = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      ["Payment HTTP Test Organization"],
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
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, organization_id, role`,
      [
        organizationId,
        "HTTP Test Owner",
        `owner-${randomUUID()}@test.local`,
        "test-password-hash",
        "owner",
        true,
      ],
    );

    userId = user.rows[0].id;

    // Generate a genuine JWT using the application's token utility.
    accessToken = generateAccessToken(user.rows[0]);

    const student = await studentRepository.create({
      organizationId,
      name: "HTTP Test Student",
      admissionNumber: `ADM-${randomUUID()}`,
    });

    studentId = student.id;

    const invoice = await pool.query(
      `INSERT INTO fee_invoices (
    organization_id,
    student_id,
    description,
    amount_due,
    due_date,
    created_by
  )
  VALUES ($1, $2, $3, $4, CURRENT_DATE, $5)
  RETURNING id`,
      [
        organizationId,
        studentId,
        "HTTP Integration Invoice",
        "1000.00",
        userId,
      ],
    );

    invoiceId = invoice.rows[0].id;
  });

  async function createAdminUser() {
    const admin = await pool.query(
      `INSERT INTO users (
      organization_id,
      name,
      email,
      password_hash,
      role,
      is_active
    )
    VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING id, organization_id, role`,
      [
        organizationId,
        "HTTP Test Admin",
        `admin-${randomUUID()}@test.local`,
        "test-password-hash",
        "admin",
        true,
      ],
    );

    return {
      user: admin.rows[0],
      token: generateAccessToken(admin.rows[0]),
    };
  }

  afterEach(async () => {
    if (!organizationId) return;

    await pool.query(
      "DELETE FROM whatsapp_messages WHERE organization_id = $1",
      [organizationId],
    );

    await pool.query("DELETE FROM audit_logs WHERE organization_id = $1", [
      organizationId,
    ]);

    await pool.query("DELETE FROM payments WHERE organization_id = $1", [
      organizationId,
    ]);

    await pool.query("DELETE FROM fee_invoices WHERE organization_id = $1", [
      organizationId,
    ]);

    await pool.query("DELETE FROM students WHERE organization_id = $1", [
      organizationId,
    ]);

    await pool.query("DELETE FROM users WHERE organization_id = $1", [
      organizationId,
    ]);

    await pool.query(
      "DELETE FROM organization_receipt_counters WHERE organization_id = $1",
      [organizationId],
    );

    await pool.query("DELETE FROM organizations WHERE id = $1", [
      organizationId,
    ]);

    organizationId = null;
    userId = null;
    accessToken = null;
    studentId = null;
    invoiceId = null;
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  test("rejects requests without authentication", async () => {
    const response = await request(app).get("/api/v1/payments");

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe("AUTHENTICATION_REQUIRED");
  });

  test("allows an authenticated owner to access payment history", async () => {
    const response = await request(app)
      .get("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    expect(response.body.message).toBe(
      "Payment history retrieved successfully",
    );

    expect(response.body.data.payments).toEqual([]);
  });

  test("returns correct default pagination metadata", async () => {
    const response = await request(app)
      .get("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`);

    expect(response.status).toBe(200);

    expect(response.body.data.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
    });
  });

  test("rejects invalid pagination query parameters", async () => {
    const response = await request(app)
      .get("/api/v1/payments?page=0")
      .set("Cookie", `accessToken=${accessToken}`);

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Validation failed");
  });

  test("returns real payment records with search, filters and pagination", async () => {
    const records = [
      {
        amount: "100.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      {
        amount: "200.00",
        paymentMethod: "cash",
        receivedAt: "2026-11-02T10:00:00.000Z",
      },
      {
        amount: "300.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-03T10:00:00.000Z",
      },
    ];

    const createdPayments = [];

    for (const record of records) {
      const result = await paymentService.recordPayment(
        {
          invoiceId,
          ...record,
        },
        {
          id: userId,
          organizationId,
        },
        randomUUID(),
      );

      createdPayments.push(result.payment);
    }

    const cookie = `accessToken=${accessToken}`;

    // Pagination: newest payment should appear first.
    const pageResponse = await request(app)
      .get("/api/v1/payments")
      .query({ page: 1, limit: 2 })
      .set("Cookie", cookie);

    expect(pageResponse.status).toBe(200);
    expect(pageResponse.body.data.payments).toHaveLength(2);
    expect(pageResponse.body.data.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    expect(pageResponse.body.data.payments[0].amount).toBe("300.00");

    // Search by student name.
    const searchResponse = await request(app)
      .get("/api/v1/payments")
      .query({ search: "HTTP Test Student" })
      .set("Cookie", cookie);

    expect(searchResponse.status).toBe(200);
    expect(searchResponse.body.data.pagination.total).toBe(3);

    // Search by receipt number.
    const receiptResponse = await request(app)
      .get("/api/v1/payments")
      .query({ search: createdPayments[0].receipt_number })
      .set("Cookie", cookie);

    expect(receiptResponse.status).toBe(200);
    expect(receiptResponse.body.data.pagination.total).toBe(1);

    // Filter by payment method.
    const methodResponse = await request(app)
      .get("/api/v1/payments")
      .query({ paymentMethod: "cash" })
      .set("Cookie", cookie);

    expect(methodResponse.status).toBe(200);
    expect(methodResponse.body.data.pagination.total).toBe(1);

    // Inclusive date range: November 1 through November 2.
    const dateResponse = await request(app)
      .get("/api/v1/payments")
      .query({
        from: "2026-11-01",
        to: "2026-11-02",
      })
      .set("Cookie", cookie);

    expect(dateResponse.status).toBe(200);
    expect(dateResponse.body.data.pagination.total).toBe(2);
  });

  test("prevents one organization from accessing another organization's payments", async () => {
    // Create a payment in Organization A.
    await paymentService.recordPayment(
      {
        invoiceId,
        amount: "100.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      {
        id: userId,
        organizationId,
      },
      randomUUID(),
    );

    // Create Organization B.
    const secondOrganization = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      ["Second HTTP Test Organization"],
    );

    const secondOrganizationId = secondOrganization.rows[0].id;

    try {
      // Create Owner B.
      const secondUser = await pool.query(
        `INSERT INTO users (
        organization_id,
        name,
        email,
        password_hash,
        role,
        is_active
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, organization_id, role`,
        [
          secondOrganizationId,
          "Second HTTP Test Owner",
          `owner-${randomUUID()}@test.local`,
          "test-password-hash",
          "owner",
          true,
        ],
      );

      const secondAccessToken = generateAccessToken(secondUser.rows[0]);

      // Owner B requests payment history.
      const response = await request(app)
        .get("/api/v1/payments")
        .set("Cookie", `accessToken=${secondAccessToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.payments).toHaveLength(0);
      expect(response.body.data.pagination.total).toBe(0);
    } finally {
      await pool.query("DELETE FROM users WHERE organization_id = $1", [
        secondOrganizationId,
      ]);

      await pool.query("DELETE FROM organizations WHERE id = $1", [
        secondOrganizationId,
      ]);
    }
  });
  test("returns a payment receipt for an authenticated owner", async () => {
    const result = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "100.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      {
        id: userId,
        organizationId,
      },
      randomUUID(),
    );

    const response = await request(app)
      .get(`/api/v1/payments/${result.payment.id}/receipt`)
      .set("Cookie", `accessToken=${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe(
      "Payment receipt retrieved successfully",
    );

    const receipt = response.body.data.receipt;

    expect(receipt.payment_id).toBe(result.payment.id);
    expect(receipt.receipt_number).toBe(result.payment.receipt_number);
    expect(receipt.amount).toBe("100.00");
    expect(receipt.payment_method).toBe("upi");
    expect(receipt.student_name).toBe("HTTP Test Student");
    expect(receipt.invoice_description).toBe("HTTP Integration Invoice");
    expect(receipt.organization_name).toBe("Payment HTTP Test Organization");
  });
  test("rejects an invalid payment ID when retrieving a receipt", async () => {
    const response = await request(app)
      .get("/api/v1/payments/invalid-id/receipt")
      .set("Cookie", `accessToken=${accessToken}`);

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe("INVALID_PAYMENT_ID");
  });
  test("prevents another organization from accessing a payment receipt", async () => {
    const result = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "100.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      {
        id: userId,
        organizationId,
      },
      randomUUID(),
    );

    const secondOrganization = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      ["Second Receipt Test Organization"],
    );

    const secondOrganizationId = secondOrganization.rows[0].id;

    try {
      const secondUser = await pool.query(
        `INSERT INTO users (
        organization_id,
        name,
        email,
        password_hash,
        role,
        is_active
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, organization_id, role`,
        [
          secondOrganizationId,
          "Second Receipt Test Owner",
          `owner-${randomUUID()}@test.local`,
          "test-password-hash",
          "owner",
          true,
        ],
      );

      const secondAccessToken = generateAccessToken(secondUser.rows[0]);

      const response = await request(app)
        .get(`/api/v1/payments/${result.payment.id}/receipt`)
        .set("Cookie", `accessToken=${secondAccessToken}`);

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
      expect(response.body.code).toBe("PAYMENT_NOT_FOUND");
    } finally {
      await pool.query("DELETE FROM users WHERE organization_id = $1", [
        secondOrganizationId,
      ]);

      await pool.query("DELETE FROM organizations WHERE id = $1", [
        secondOrganizationId,
      ]);
    }
  });
  test("creates a payment through HTTP and returns its receipt details", async () => {
    const response = await request(app)
      .post("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        invoiceId,
        amount: "500.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("Payment recorded successfully");

    expect(response.body.data.alreadyProcessed).toBe(false);
    expect(response.body.data.payment.amount).toBe("500.00");
    expect(response.body.data.payment.payment_method).toBe("upi");
    expect(response.body.data.payment.organization_id).toBe(organizationId);
    expect(response.body.data.receiptNotificationQueued).toBe(false);
  });
  test("rejects payment creation without an idempotency key", async () => {
    const response = await request(app)
      .post("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`)
      .send({
        invoiceId,
        amount: "500.00",
        paymentMethod: "upi",
      });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
  });
  test("rejects invalid payment data through HTTP validation", async () => {
    const response = await request(app)
      .post("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        invoiceId,
        amount: "-500",
        paymentMethod: "bitcoin",
      });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Validation failed");
  });
  test("handles HTTP payment retries idempotently", async () => {
    const idempotencyKey = randomUUID();

    const payload = {
      invoiceId,
      amount: "500.00",
      paymentMethod: "upi",
      receivedAt: "2026-11-01T10:00:00.000Z",
    };

    const firstResponse = await request(app)
      .post("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`)
      .set("Idempotency-Key", idempotencyKey)
      .send(payload);

    const retryResponse = await request(app)
      .post("/api/v1/payments")
      .set("Cookie", `accessToken=${accessToken}`)
      .set("Idempotency-Key", idempotencyKey)
      .send(payload);

    expect(firstResponse.status).toBe(201);
    expect(retryResponse.status).toBe(200);

    expect(firstResponse.body.data.payment.id).toBe(
      retryResponse.body.data.payment.id,
    );

    expect(retryResponse.body.data.alreadyProcessed).toBe(true);

    const paymentCount = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM payments
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(paymentCount.rows[0].count).toBe(1);
  });
  test("allows an authenticated admin to access payment history", async () => {
    const { token } = await createAdminUser();

    const response = await request(app)
      .get("/api/v1/payments")
      .set("Cookie", `accessToken=${token}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.payments).toEqual([]);
  });
  test("allows an authenticated admin to create a payment", async () => {
    const { token } = await createAdminUser();

    const response = await request(app)
      .post("/api/v1/payments")
      .set("Cookie", `accessToken=${token}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        invoiceId,
        amount: "500.00",
        paymentMethod: "cash",
      });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.payment.organization_id).toBe(organizationId);
    expect(response.body.data.payment.amount).toBe("500.00");
  });
});
/**
 * Supertest: sends HTTP requests directly to Express without starting a server.
 * Dependency Injection: we inject test-database repositories into the application.
 * Real authentication: JWT cookie verification and database user lookup both execute.
 * Isolation: production app.js and production database are never imported.
 */
