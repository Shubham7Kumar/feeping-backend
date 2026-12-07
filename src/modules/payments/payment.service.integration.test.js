require("dotenv").config();

const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const TransactionManager = require("../../infrastructure/database/TransactionManager");

const PaymentRepository = require("./payment.repository");
const PaymentService = require("./payment.service");

const AuditRepository = require("../audit/audit.repository");
const ConsentRepository = require("../notifications/consent.repository");
const StudentRepository = require("../students/student.repository");

describe("PaymentService PostgreSQL integration", () => {
  let pool;
  let paymentService;

  let organizationId;
  let userId;
  let studentId;
  let invoiceId;

  const testUser = () => ({
    id: userId,
    organizationId,
  });

  beforeAll(() => {
    pool = createTestPool();

    const paymentRepository = new PaymentRepository(pool);
    const auditRepository = new AuditRepository();
    const consentRepository = new ConsentRepository();
    const studentRepository = new StudentRepository(pool);
    const transactionManager = new TransactionManager(pool);

    paymentService = new PaymentService(
      paymentRepository,
      auditRepository,
      consentRepository,
      studentRepository,
      transactionManager,
    );
  });

  beforeEach(async () => {
    const organization = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      [`Integration Test`],
    );

    organizationId = organization.rows[0].id;

    const user = await pool.query(
      `INSERT INTO users (
         organization_id,
         name,
         email,
         password_hash,
         role
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        organizationId,
        "Integration Owner",
        `owner-${randomUUID()}@test.local`,
        "test-password-hash",
        "owner",
      ],
    );

    userId = user.rows[0].id;

    const studentRepository = new StudentRepository(pool);

    const student = await studentRepository.create({
      organizationId,
      name: "Test Student",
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
        "Integration Test Invoice",
        "1000.00",
        userId,
      ],
    );

    invoiceId = invoice.rows[0].id;
  });

  afterEach(async () => {
    if (!organizationId) return;

    await pool.query(
      "DELETE FROM whatsapp_messages WHERE organization_id = $1",
      [organizationId],
    );

    await pool.query("DELETE FROM audit_logs WHERE organization_id = $1", [
      organizationId,
    ]);

    await pool.query(
      "DELETE FROM payment_adjustments WHERE organization_id = $1",
      [organizationId],
    );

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
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  test("records a payment, creates audit log and handles retry idempotently", async () => {
    const idempotencyKey = randomUUID();

    const paymentData = {
      invoiceId,
      amount: "700.00",
      paymentMethod: "upi",
      receivedAt: "2026-11-01T10:00:00.000Z",
    };

    // First request: actual PostgreSQL transaction.
    const firstResult = await paymentService.recordPayment(
      paymentData,
      testUser(),
      idempotencyKey,
    );

    expect(firstResult.alreadyProcessed).toBe(false);
    expect(firstResult.payment.amount).toBe("700.00");
    expect(firstResult.payment.receipt_number).toBe("IT-000001");
    expect(firstResult.receiptNotificationQueued).toBe(false);

    // Verify recorded paid amount in PostgreSQL.
    const paymentRepository = new PaymentRepository(pool);

    const recordedPaid = await paymentRepository.getRecordedPaidAmount(
      invoiceId,
      organizationId,
      pool,
    );

    expect(recordedPaid).toBe("700.00");

    const outstanding = 1000 - Number(recordedPaid);

    expect(outstanding).toBe(300);

    // Verify audit log was committed.
    const auditResult = await pool.query(
      `SELECT action, entity_type, entity_id
       FROM audit_logs
       WHERE organization_id = $1`,
      [organizationId],
    );

    expect(auditResult.rows).toHaveLength(1);
    expect(auditResult.rows[0].action).toBe("payment.recorded");
    expect(auditResult.rows[0].entity_id).toBe(firstResult.payment.id);

    // Retry the same request with the same key.
    const retryResult = await paymentService.recordPayment(
      paymentData,
      testUser(),
      idempotencyKey,
    );

    expect(retryResult.alreadyProcessed).toBe(true);
    expect(retryResult.payment.id).toBe(firstResult.payment.id);

    // No duplicate payment.
    const paymentCount = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM payments
       WHERE organization_id = $1`,
      [organizationId],
    );

    expect(paymentCount.rows[0].count).toBe(1);

    // No duplicate audit log.
    const auditCount = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM audit_logs
       WHERE organization_id = $1`,
      [organizationId],
    );

    expect(auditCount.rows[0].count).toBe(1);
  });

  test("rolls back payment and receipt counter when audit logging fails", async () => {
    const idempotencyKey = randomUUID();

    const originalAuditRepository = paymentService.auditRepository;

    // Simulate a failure after payment insertion.
    paymentService.auditRepository = {
      async create() {
        throw new Error("Simulated audit database failure");
      },
    };

    try {
      await expect(
        paymentService.recordPayment(
          {
            invoiceId,
            amount: "700.00",
            paymentMethod: "upi",
            receivedAt: "2026-11-01T10:00:00.000Z",
          },
          testUser(),
          idempotencyKey,
        ),
      ).rejects.toThrow("Simulated audit database failure");
    } finally {
      // Restore the actual repository.
      paymentService.auditRepository = originalAuditRepository;
    }

    // Payment must not exist.
    const payments = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM payments
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(payments.rows[0].count).toBe(0);

    // Audit record must not exist.
    const audits = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM audit_logs
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(audits.rows[0].count).toBe(0);

    // Receipt counter increment must also roll back.
    const counter = await pool.query(
      `SELECT last_number
     FROM organization_receipt_counters
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(counter.rows).toHaveLength(0);
  });

  test("prevents concurrent payments from exceeding invoice balance", async () => {
    const requests = [
      {
        amount: "700.00",
        idempotencyKey: randomUUID(),
      },
      {
        amount: "500.00",
        idempotencyKey: randomUUID(),
      },
    ];

    // Start both real payment transactions concurrently.
    const results = await Promise.allSettled(
      requests.map(({ amount, idempotencyKey }) =>
        paymentService.recordPayment(
          {
            invoiceId,
            amount,
            paymentMethod: "upi",
            receivedAt: "2026-11-01T10:00:00.000Z",
          },
          testUser(),
          idempotencyKey,
        ),
      ),
    );

    const successful = results.filter(
      (result) => result.status === "fulfilled",
    );

    const rejected = results.filter((result) => result.status === "rejected");

    // Exactly one request must succeed.
    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // The other request must fail because the balance is insufficient.
    expect(rejected[0].reason.code).toBe("PAYMENT_EXCEEDS_BALANCE");

    // Verify actual committed payments in PostgreSQL.
    const paymentResult = await pool.query(
      `SELECT
       COUNT(*)::int AS count,
       COALESCE(SUM(amount), 0)::numeric(12,2) AS total
     FROM payments
     WHERE organization_id = $1
       AND invoice_id = $2`,
      [organizationId, invoiceId],
    );

    expect(paymentResult.rows[0].count).toBe(1);

    const totalPaid = Number(paymentResult.rows[0].total);

    expect(totalPaid).toBeLessThanOrEqual(1000);

    const outstanding = 1000 - totalPaid;

    expect(outstanding).toBeGreaterThanOrEqual(0);

    // Exactly one audit record.
    const auditResult = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM audit_logs
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(auditResult.rows[0].count).toBe(1);

    // Only one receipt number should have been consumed.
    const counterResult = await pool.query(
      `SELECT last_number
     FROM organization_receipt_counters
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(counterResult.rows[0].last_number).toBe("1");

    console.log({
      successfulAmount: totalPaid,
      outstanding,
      successfulRequests: successful.length,
      rejectedRequests: rejected.length,
    });
  });

  test("prevents one organization from paying another organization's invoice", async () => {
    // Create a second organization and its owner.
    const otherOrganizationResult = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      [`Other Organization ${randomUUID()}`],
    );

    const otherOrganizationId = otherOrganizationResult.rows[0].id;

    const otherUserResult = await pool.query(
      `INSERT INTO users (
       organization_id,
       name,
       email,
       password_hash,
       role
     )
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
      [
        otherOrganizationId,
        "Other Owner",
        `other-${randomUUID()}@test.local`,
        "test-password-hash",
        "owner",
      ],
    );

    const otherUserId = otherUserResult.rows[0].id;

    try {
      await expect(
        paymentService.recordPayment(
          {
            invoiceId,
            amount: "500.00",
            paymentMethod: "upi",
          },
          {
            id: otherUserId,
            organizationId: otherOrganizationId,
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: "INVOICE_NOT_FOUND",
      });

      // Organization A must have no payment.
      const paymentResult = await pool.query(
        `SELECT COUNT(*)::int AS count
       FROM payments
       WHERE organization_id = $1`,
        [organizationId],
      );

      expect(paymentResult.rows[0].count).toBe(0);

      // Organization A must have no audit record.
      const auditResult = await pool.query(
        `SELECT COUNT(*)::int AS count
       FROM audit_logs
       WHERE organization_id = $1`,
        [organizationId],
      );

      expect(auditResult.rows[0].count).toBe(0);

      // Organization A must have no receipt counter.
      const counterResult = await pool.query(
        `SELECT COUNT(*)::int AS count
       FROM organization_receipt_counters
       WHERE organization_id = $1`,
        [organizationId],
      );

      expect(counterResult.rows[0].count).toBe(0);
    } finally {
      await pool.query("DELETE FROM users WHERE organization_id = $1", [
        otherOrganizationId,
      ]);

      await pool.query("DELETE FROM organizations WHERE id = $1", [
        otherOrganizationId,
      ]);
    }
  });

  test("rejects payment exceeding invoice balance", async () => {
    await expect(
      paymentService.recordPayment(
        {
          invoiceId,
          amount: "1001.00",
          paymentMethod: "upi",
        },
        testUser(),
        randomUUID(),
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "PAYMENT_EXCEEDS_BALANCE",
    });

    const result = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM payments
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(result.rows[0].count).toBe(0);

    const auditResult = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM audit_logs
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(auditResult.rows[0].count).toBe(0);
  });

  test("records payment using the adjustment-aware outstanding balance", async () => {
    // 1. Record the initial payment of ₹700.
    const firstPayment = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "700.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      testUser(),
      randomUUID(),
    );

    // 2. Apply a negative ₹100 adjustment.
    // Effective paid = ₹700 - ₹100 = ₹600.
    // Outstanding = ₹1000 - ₹600 = ₹400.
    await pool.query(
      `INSERT INTO payment_adjustments (
       organization_id,
       payment_id,
       amount_delta,
       adjustment_type,
       reason,
       created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        organizationId,
        firstPayment.payment.id,
        "-100.00",
        "correction",
        "Integration test adjustment",
        userId,
      ],
    );

    // 3. A payment of ₹400 should now be accepted.
    const secondPayment = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "400.00",
        paymentMethod: "cash",
        receivedAt: "2026-11-02T10:00:00.000Z",
      },
      testUser(),
      randomUUID(),
    );

    expect(secondPayment.alreadyProcessed).toBe(false);
    expect(secondPayment.payment.amount).toBe("400.00");

    // 4. Verify original recorded amount and effective balance separately.
    const paymentRepository = new PaymentRepository(pool);

    const recordedPaid = await paymentRepository.getRecordedPaidAmount(
      invoiceId,
      organizationId,
      pool,
    );

    const effectivePaid = await paymentRepository.getEffectivePaidAmount(
      invoiceId,
      organizationId,
      pool,
    );

    expect(recordedPaid).toBe("1100.00");
    expect(Number(effectivePaid)).toBe(1000);
  });

  test("rejects reuse of idempotency key with different payment data", async () => {
    const idempotencyKey = `payment-${randomUUID()}`;

    const firstResult = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "500.00",
        paymentMethod: "upi",
      },
      testUser(),
      idempotencyKey,
    );

    expect(firstResult.alreadyProcessed).toBe(false);

    await expect(
      paymentService.recordPayment(
        {
          invoiceId,
          amount: "600.00",
          paymentMethod: "upi",
        },
        testUser(),
        idempotencyKey,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDEMPOTENCY_KEY_CONFLICT",
    });

    const result = await pool.query(
      `SELECT COUNT(*)::int AS count,
            SUM(amount)::numeric(12,2) AS total
     FROM payments
     WHERE organization_id = $1`,
      [organizationId],
    );

    expect(result.rows[0].count).toBe(1);
    expect(result.rows[0].total).toBe("500.00");
  });

  test("retrieves a complete receipt for a payment", async () => {
    const paymentResult = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "700.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      testUser(),
      randomUUID(),
    );

    const result = await paymentService.getReceipt(
      paymentResult.payment.id,
      testUser(),
    );

    const { receipt } = result;

    expect(receipt).toBeDefined();
    expect(receipt.payment_id).toBe(paymentResult.payment.id);
    expect(receipt.organization_id).toBe(organizationId);
    expect(receipt.receipt_number).toBe("IT-000001");
    expect(receipt.amount).toBe("700.00");
    expect(receipt.payment_method).toBe("upi");

    expect(receipt.student_name).toBe("Test Student");
    expect(receipt.admission_number).toMatch(/^ADM-/);
    expect(receipt.invoice_description).toBe("Integration Test Invoice");

    expect(receipt.organization_name).toContain("Integration Test");
    expect(receipt).toHaveProperty("parent_name");
    expect(receipt.received_at).toBeTruthy();
  });

  test("rejects an invalid payment ID when retrieving a receipt", async () => {
    await expect(
      paymentService.getReceipt("not-a-valid-uuid", testUser()),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "INVALID_PAYMENT_ID",
    });
  });

  test("returns 404 when the requested payment does not exist", async () => {
    await expect(
      paymentService.getReceipt(randomUUID(), testUser()),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "PAYMENT_NOT_FOUND",
    });
  });

  test("prevents one organization from accessing another organization's receipt", async () => {
    const paymentResult = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "500.00",
        paymentMethod: "upi",
      },
      testUser(),
      randomUUID(),
    );

    const otherOrganizationResult = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      [`Other Organization ${randomUUID()}`],
    );

    const otherOrganizationId = otherOrganizationResult.rows[0].id;

    const otherUserResult = await pool.query(
      `INSERT INTO users (
         organization_id,
         name,
         email,
         password_hash,
         role
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        otherOrganizationId,
        "Other Owner",
        `other-${randomUUID()}@test.local`,
        "test-password-hash",
        "owner",
      ],
    );

    const otherUserId = otherUserResult.rows[0].id;

    try {
      await expect(
        paymentService.getReceipt(paymentResult.payment.id, {
          id: otherUserId,
          organizationId: otherOrganizationId,
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: "PAYMENT_NOT_FOUND",
      });
    } finally {
      await pool.query("DELETE FROM users WHERE organization_id = $1", [
        otherOrganizationId,
      ]);

      await pool.query("DELETE FROM organizations WHERE id = $1", [
        otherOrganizationId,
      ]);
    }
  });

  test("lists payments with pagination, newest-first ordering and search", async () => {
    const payments = [];

    for (const [amount, receivedAt] of [
      ["100.00", "2026-11-01T10:00:00.000Z"],
      ["200.00", "2026-11-02T10:00:00.000Z"],
      ["300.00", "2026-11-03T10:00:00.000Z"],
    ]) {
      const result = await paymentService.recordPayment(
        {
          invoiceId,
          amount,
          paymentMethod: "upi",
          receivedAt,
        },
        testUser(),
        randomUUID(),
      );

      payments.push(result.payment);
    }

    // Page 1 should contain the two newest payments.
    const firstPage = await paymentService.listPayments(
      { page: 1, limit: 2 },
      testUser(),
    );

    expect(firstPage.payments).toHaveLength(2);
    expect(firstPage.payments[0].id).toBe(payments[2].id);
    expect(firstPage.payments[1].id).toBe(payments[1].id);

    expect(firstPage.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    // Page 2 should contain the remaining payment.
    const secondPage = await paymentService.listPayments(
      { page: 2, limit: 2 },
      testUser(),
    );

    expect(secondPage.payments).toHaveLength(1);
    expect(secondPage.payments[0].id).toBe(payments[0].id);

    // Search by student name.
    const studentSearch = await paymentService.listPayments(
      { search: "Test Student" },
      testUser(),
    );

    expect(studentSearch.payments).toHaveLength(3);

    // Search by receipt number.
    const receiptSearch = await paymentService.listPayments(
      { search: payments[1].receipt_number },
      testUser(),
    );

    expect(receiptSearch.payments).toHaveLength(1);
    expect(receiptSearch.payments[0].id).toBe(payments[1].id);
  });

  test("filters payment history by method and inclusive date range", async () => {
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

    for (const record of records) {
      await paymentService.recordPayment(
        {
          invoiceId,
          ...record,
        },
        testUser(),
        randomUUID(),
      );
    }

    const methodResult = await paymentService.listPayments(
      { paymentMethod: "cash" },
      testUser(),
    );

    expect(methodResult.payments).toHaveLength(1);
    expect(methodResult.payments[0].payment_method).toBe("cash");

    // Both November 1 and November 2 should be included.
    const dateResult = await paymentService.listPayments(
      {
        from: "2026-11-01",
        to: "2026-11-02",
      },
      testUser(),
    );

    expect(dateResult.payments).toHaveLength(2);

    expect(
      dateResult.payments.every((payment) =>
        ["2026-11-01", "2026-11-02"].includes(
          new Date(payment.received_at).toISOString().slice(0, 10),
        ),
      ),
    ).toBe(true);
  });

  test("does not expose another organization's payments", async () => {
    // Create a payment belonging to Organization A.
    await paymentService.recordPayment(
      {
        invoiceId,
        amount: "500.00",
        paymentMethod: "upi",
      },
      testUser(),
      randomUUID(),
    );

    // Create Organization B and its owner.
    const otherOrganizationResult = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      [`Other Organization ${randomUUID()}`],
    );

    const otherOrganizationId = otherOrganizationResult.rows[0].id;

    const otherUserResult = await pool.query(
      `INSERT INTO users (
       organization_id,
       name,
       email,
       password_hash,
       role
     )
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
      [
        otherOrganizationId,
        "Other Owner",
        `other-${randomUUID()}@test.local`,
        "test-password-hash",
        "owner",
      ],
    );

    try {
      const otherUser = {
        id: otherUserResult.rows[0].id,
        organizationId: otherOrganizationId,
      };

      const result = await paymentService.listPayments(
        { page: 1, limit: 20 },
        otherUser,
      );

      expect(result.payments).toHaveLength(0);
      expect(result.pagination.total).toBe(0);
    } finally {
      await pool.query("DELETE FROM users WHERE organization_id = $1", [
        otherOrganizationId,
      ]);

      await pool.query("DELETE FROM organizations WHERE id = $1", [
        otherOrganizationId,
      ]);
    }
  });

  test("allows payment on an existing active invoice after student deactivation", async () => {
    // 1. Deactivate the student while preserving the invoice.
    await pool.query(
      `UPDATE students
     SET is_active = FALSE
     WHERE id = $1
       AND organization_id = $2`,
      [studentId, organizationId],
    );

    // 2. Confirm the student is inactive.
    const studentResult = await pool.query(
      `SELECT is_active
     FROM students
     WHERE id = $1
       AND organization_id = $2`,
      [studentId, organizationId],
    );

    expect(studentResult.rows[0].is_active).toBe(false);

    // 3. Confirm the existing invoice is still active.
    const invoiceResult = await pool.query(
      `SELECT lifecycle_status
     FROM fee_invoices
     WHERE id = $1
       AND organization_id = $2`,
      [invoiceId, organizationId],
    );

    expect(invoiceResult.rows[0].lifecycle_status).toBe("active");

    // 4. Record payment against the existing invoice.
    const result = await paymentService.recordPayment(
      {
        invoiceId,
        amount: "300.00",
        paymentMethod: "upi",
        receivedAt: "2026-11-01T10:00:00.000Z",
      },
      testUser(),
      randomUUID(),
    );

    expect(result.alreadyProcessed).toBe(false);
    expect(result.payment.amount).toBe("300.00");

    // 5. Verify payment was committed.
    const paymentResult = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM payments
     WHERE invoice_id = $1
       AND organization_id = $2`,
      [invoiceId, organizationId],
    );

    expect(paymentResult.rows[0].count).toBe(1);

    // 6. Verify receipt history remains accessible.
    const receiptResult = await paymentService.getReceipt(
      result.payment.id,
      testUser(),
    );

    expect(receiptResult.receipt.student_name).toBe("Test Student");
    expect(receiptResult.receipt.amount).toBe("300.00");
  });
  test("rejects payment on a cancelled invoice without creating payment", async () => {
    await pool.query(
      `UPDATE fee_invoices
     SET lifecycle_status = 'cancelled'
     WHERE id = $1
       AND organization_id = $2`,
      [invoiceId, organizationId],
    );

    await expect(
      paymentService.recordPayment(
        {
          invoiceId,
          amount: "300.00",
          paymentMethod: "upi",
          receivedAt: "2026-11-01T10:00:00.000Z",
        },
        testUser(),
        randomUUID(),
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "INVOICE_NOT_ACTIVE",
    });

    const paymentResult = await pool.query(
      `SELECT COUNT(*)::int AS count
     FROM payments
     WHERE invoice_id = $1
       AND organization_id = $2`,
      [invoiceId, organizationId],
    );

    expect(paymentResult.rows[0].count).toBe(0);
  });
});
