require("dotenv").config();

const express = require("express");
const cookieParser = require("cookie-parser");
const request = require("supertest");
const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const TransactionManager = require("../../infrastructure/database/TransactionManager");

const AuthRepository = require("../auth/auth.repository");
const InvoiceRepository = require("./invoice.repository");
const InvoiceService = require("./invoice.service");
const InvoiceController = require("./invoice.controller");
const StudentRepository = require("../students/student.repository");
const createInvoiceRoutes = require("./invoice.routes");

const createAuthenticate = require("../../shared/middleware/authenticate");
const { generateAccessToken } = require("../../shared/utils/token");
const errorHandler = require("../../shared/middleware/errorHandler");

describe("Invoice HTTP integration", () => {
  let pool;
  let app;
  let invoiceService;
  let studentRepository;

  let organizationId;
  let userId;
  let accessToken;
  let studentId;
  let invoiceId;

  let otherOrganizationId = null;

  beforeAll(() => {
    pool = createTestPool();

    const authRepository = new AuthRepository(pool);
    const invoiceRepository = new InvoiceRepository(pool);
    studentRepository = new StudentRepository(pool);

    const transactionManager = new TransactionManager(pool);

    invoiceService = new InvoiceService(
      invoiceRepository,
      studentRepository,
      transactionManager,
    );

    const invoiceController = new InvoiceController(invoiceService);
    const authenticate = createAuthenticate(authRepository);

    app = express();
    app.use(express.json());
    app.use(cookieParser());

    app.use(
      "/api/v1/invoices",
      createInvoiceRoutes(invoiceController, authenticate),
    );

    app.use(errorHandler);
  });

  beforeEach(async () => {
    const organization = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      [`Invoice HTTP Test ${randomUUID()}`],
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
      VALUES ($1, $2, $3, $4, 'owner', TRUE)
      RETURNING id, organization_id, role`,
      [
        organizationId,
        "Invoice HTTP Owner",
        `owner-${randomUUID()}@test.local`,
        "test-password-hash",
      ],
    );

    userId = user.rows[0].id;
    accessToken = generateAccessToken(user.rows[0]);

    const student = await studentRepository.create({
      organizationId,
      name: "Invoice HTTP Student",
      admissionNumber: `INV-${randomUUID()}`,
    });

    studentId = student.id;

    const invoice = await invoiceService.createInvoice(
      {
        studentId,
        description: "HTTP Test Invoice",
        amountDue: "1500.00",
        dueDate: "2026-12-20",
      },
      {
        id: userId,
        organizationId,
      },
    );

    invoiceId = invoice.id;
  });

  afterEach(async () => {
    if (organizationId) {
      await pool.query(
        `DELETE FROM payment_adjustments WHERE organization_id = $1`,
        [organizationId],
      );

      await pool.query(`DELETE FROM payments WHERE organization_id = $1`, [
        organizationId,
      ]);

      await pool.query(`DELETE FROM fee_invoices WHERE organization_id = $1`, [
        organizationId,
      ]);

      await pool.query(`DELETE FROM students WHERE organization_id = $1`, [
        organizationId,
      ]);

      await pool.query(`DELETE FROM users WHERE organization_id = $1`, [
        organizationId,
      ]);

      await pool.query(`DELETE FROM organizations WHERE id = $1`, [
        organizationId,
      ]);
    }

    if (otherOrganizationId) {
      await pool.query(
        `DELETE FROM payment_adjustments WHERE organization_id = $1`,
        [otherOrganizationId],
      );

      await pool.query(`DELETE FROM payments WHERE organization_id = $1`, [
        otherOrganizationId,
      ]);

      await pool.query(`DELETE FROM fee_invoices WHERE organization_id = $1`, [
        otherOrganizationId,
      ]);

      await pool.query(`DELETE FROM students WHERE organization_id = $1`, [
        otherOrganizationId,
      ]);

      await pool.query(`DELETE FROM users WHERE organization_id = $1`, [
        otherOrganizationId,
      ]);

      await pool.query(`DELETE FROM organizations WHERE id = $1`, [
        otherOrganizationId,
      ]);
    }

    organizationId = null;
    otherOrganizationId = null;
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

  const authenticatedRequest = (method, path) =>
    request(app)[method](path).set("Cookie", `accessToken=${accessToken}`);

  test("rejects requests without authentication", async () => {
    const response = await request(app).get("/api/v1/invoices");

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
  });

  test("allows an authenticated owner to list invoices", async () => {
    const response = await authenticatedRequest("get", "/api/v1/invoices");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });

  test("allows an authenticated admin to access invoices", async () => {
    const admin = await pool.query(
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
        "Invoice HTTP Admin",
        `admin-${randomUUID()}@test.local`,
        "test-password-hash",
      ],
    );

    const adminToken = generateAccessToken(admin.rows[0]);

    const response = await request(app)
      .get("/api/v1/invoices")
      .set("Cookie", `accessToken=${adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });

  test("rejects invalid pagination parameters", async () => {
    const response = await authenticatedRequest(
      "get",
      "/api/v1/invoices?page=0",
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
  });

  test("creates an invoice through HTTP", async () => {
    const response = await authenticatedRequest(
      "post",
      "/api/v1/invoices",
    ).send({
      studentId,
      description: "Created through HTTP",
      amountDue: "750.00",
      dueDate: "2026-12-25",
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.invoice.organization_id).toBe(organizationId);
    expect(response.body.data.invoice.student_id).toBe(studentId);
    expect(response.body.data.invoice.amount_due).toBe("750.00");
  });

  test("rejects invalid invoice creation data", async () => {
    const response = await authenticatedRequest(
      "post",
      "/api/v1/invoices",
    ).send({
      studentId,
      description: "Invalid Invoice",
      amountDue: "-100",
      dueDate: "2026-02-30",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
  });

  test("rejects invoice creation when amountDue is missing", async () => {
    const response = await authenticatedRequest(
      "post",
      "/api/v1/invoices",
    ).send({
      studentId,
      description: "Missing Amount",
      dueDate: "2026-12-25",
    });

    expect(response.status).toBe(400);
  });

  test("retrieves an invoice by ID through HTTP", async () => {
    const response = await authenticatedRequest(
      "get",
      `/api/v1/invoices/${invoiceId}`,
    );

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.invoice.id).toBe(invoiceId);
  });

  test("rejects malformed invoice UUIDs", async () => {
    const response = await authenticatedRequest(
      "get",
      "/api/v1/invoices/not-a-uuid",
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
  });

  test("updates an invoice through HTTP", async () => {
    const response = await authenticatedRequest(
      "patch",
      `/api/v1/invoices/${invoiceId}`,
    ).send({
      description: "Updated through HTTP",
      dueDate: "2026-12-28",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.description).toBe("Updated through HTTP");
  });

  test("rejects an empty invoice update", async () => {
    const response = await authenticatedRequest(
      "patch",
      `/api/v1/invoices/${invoiceId}`,
    ).send({});

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation failed");
  });

  test("rejects unknown invoice update fields", async () => {
    const response = await authenticatedRequest(
      "patch",
      `/api/v1/invoices/${invoiceId}`,
    ).send({
      description: "Updated description",
      organizationId,
    });

    expect(response.status).toBe(400);
  });

  test("cancels an invoice through HTTP", async () => {
    const response = await authenticatedRequest(
      "post",
      `/api/v1/invoices/${invoiceId}/cancel`,
    );

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.lifecycle_status).toBe("cancelled");
  });

  test("rejects cancelling an invoice through HTTP when payment history exists", async () => {
    const paymentResult = await pool.query(
      `INSERT INTO payments (
       organization_id,
       invoice_id,
       receipt_number,
       amount,
       payment_method,
       received_at,
       idempotency_key,
       request_fingerprint,
       recorded_by
     )
     VALUES ($1, $2, $3, $4, $5, NOW(), $6, $7, $8)
     RETURNING id, amount`,
      [
        organizationId,
        invoiceId,
        `IT-${randomUUID()}`,
        "500.00",
        "upi",
        randomUUID(),
        "a".repeat(64),
        userId,
      ],
    );

    const payment = paymentResult.rows[0];

    const response = await authenticatedRequest(
      "post",
      `/api/v1/invoices/${invoiceId}/cancel`,
    );

    expect(response.status).toBe(409);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe("INVOICE_HAS_PAYMENT_HISTORY");

    const invoiceResult = await pool.query(
      `SELECT lifecycle_status
     FROM fee_invoices
     WHERE id = $1 AND organization_id = $2`,
      [invoiceId, organizationId],
    );

    expect(invoiceResult.rows[0].lifecycle_status).toBe("active");

    const savedPaymentResult = await pool.query(
      `SELECT id, amount
     FROM payments
     WHERE id = $1 AND organization_id = $2`,
      [payment.id, organizationId],
    );

    expect(savedPaymentResult.rows).toHaveLength(1);
    expect(savedPaymentResult.rows[0].amount).toBe("500.00");
  });

  test("prevents another organization from retrieving an invoice", async () => {
    const organization = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      [`Other Invoice Organization ${randomUUID()}`],
    );

    otherOrganizationId = organization.rows[0].id;

    const otherUser = await pool.query(
      `INSERT INTO users (
        organization_id,
        name,
        email,
        password_hash,
        role,
        is_active
      )
      VALUES ($1, $2, $3, $4, 'owner', TRUE)
      RETURNING id, organization_id, role`,
      [
        otherOrganizationId,
        "Other Invoice Owner",
        `other-${randomUUID()}@test.local`,
        "test-password-hash",
      ],
    );

    const otherToken = generateAccessToken(otherUser.rows[0]);

    const response = await request(app)
      .get(`/api/v1/invoices/${invoiceId}`)
      .set("Cookie", `accessToken=${otherToken}`);

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
  });
});
