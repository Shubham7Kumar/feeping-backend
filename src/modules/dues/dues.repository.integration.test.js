
require("dotenv").config();

const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const DuesRepository = require("./dues.repository");

describe("DuesRepository PostgreSQL integration", () => {
  let pool;
  let duesRepository;

  let organizationId;
  let otherOrganizationId;
  let userId;
  let otherUserId;
  let studentId;
  let otherStudentId;

  beforeAll(() => {
    pool = createTestPool();
    duesRepository = new DuesRepository(pool);
  });

  async function createOrganization(name) {
    const result = await pool.query(
      `INSERT INTO organizations (name, timezone)
       VALUES ($1, 'Asia/Kolkata')
       RETURNING id`,
      [`${name} ${randomUUID()}`],
    );

    return result.rows[0].id;
  }

  async function createUser(orgId) {
    const result = await pool.query(
      `INSERT INTO users (
        organization_id, name, email, password_hash, role
      )
      VALUES ($1, $2, $3, $4, 'owner')
      RETURNING id`,
      [
        orgId,
        "Dues Test Owner",
        `dues-${randomUUID()}@test.local`,
        "test-password-hash",
      ],
    );

    return result.rows[0].id;
  }

  async function createStudent(orgId, name) {
    const result = await pool.query(
      `INSERT INTO students (
        organization_id, name, admission_number
      )
      VALUES ($1, $2, $3)
      RETURNING id`,
      [orgId, name, `ADM-${randomUUID()}`],
    );

    return result.rows[0].id;
  }

  async function createInvoice(
    orgId,
    student,
    user,
    amount,
    dueOffset = 0,
    status = "active",
  ) {
    const result = await pool.query(
      `INSERT INTO fee_invoices (
        organization_id,
        student_id,
        description,
        amount_due,
        due_date,
        lifecycle_status,
        created_by
      )
      VALUES (
        $1, $2, $3, $4,
        (NOW() AT TIME ZONE 'Asia/Kolkata')::date + $5::integer,
        $6, $7
      )
      RETURNING id`,
      [
        orgId,
        student,
        "Dues Integration Test Invoice",
        amount,
        dueOffset,
        status,
        user,
      ],
    );

    return result.rows[0].id;
  }

  async function createPayment(orgId, invoice, user, amount) {
    const result = await pool.query(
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
      VALUES ($1, $2, $3, $4, 'upi', NOW(), $5, $6, $7)
      RETURNING id`,
      [
        orgId,
        invoice,
        `FP-DUES-${randomUUID()}`,
        amount,
        randomUUID(),
        randomUUID(),
        user,
      ],
    );

    return result.rows[0].id;
  }

  async function createAdjustment(
    orgId,
    payment,
    user,
    amountDelta,
  ) {
    await pool.query(
      `INSERT INTO payment_adjustments (
        organization_id,
        payment_id,
        amount_delta,
        adjustment_type,
        reason,
        created_by
      )
      VALUES ($1, $2, $3, 'correction', $4, $5)`,
      [
        orgId,
        payment,
        amountDelta,
        "Dues integration test adjustment",
        user,
      ],
    );
  }

  beforeEach(async () => {
    organizationId = await createOrganization("Dues Test");
    otherOrganizationId = await createOrganization("Other Dues Test");

    userId = await createUser(organizationId);
    otherUserId = await createUser(otherOrganizationId);

    studentId = await createStudent(
      organizationId,
      "Dues Test Student",
    );

    otherStudentId = await createStudent(
      otherOrganizationId,
      "Other Organization Student",
    );
  });

  afterEach(async () => {
    for (const orgId of [organizationId, otherOrganizationId]) {
      if (!orgId) continue;

      await pool.query(
        `DELETE FROM payment_adjustments WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(
        `DELETE FROM payments WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(
        `DELETE FROM fee_invoices WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(
        `DELETE FROM students WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(
        `DELETE FROM users WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(
        `DELETE FROM organization_receipt_counters WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(
        `DELETE FROM organizations WHERE id = $1`,
        [orgId],
      );
    }

    organizationId = null;
    otherOrganizationId = null;
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test("classifies upcoming, due today and overdue invoices", async () => {
    await createInvoice(
      organizationId,
      studentId,
      userId,
      "100.00",
      -1,
    );

    await createInvoice(
      organizationId,
      studentId,
      userId,
      "200.00",
      0,
    );

    await createInvoice(
      organizationId,
      studentId,
      userId,
      "300.00",
      1,
    );

    const result = await duesRepository.getDues(organizationId, {
      page: 1,
      limit: 20,
      status: "all",
    });

    expect(result.summary).toMatchObject({
      total_count: 3,
      upcoming_count: 1,
      due_today_count: 1,
      overdue_count: 1,
      total_outstanding: "600.00",
      upcoming_amount: "300.00",
      due_today_amount: "200.00",
      overdue_amount: "100.00",
    });

    expect(result.dues).toHaveLength(3);

    expect(result.dues.map((due) => due.due_status)).toEqual([
      "overdue",
      "due_today",
      "upcoming",
    ]);
  });

  test("calculates outstanding balance using payment adjustments", async () => {
    const invoiceId = await createInvoice(
      organizationId,
      studentId,
      userId,
      "1000.00",
      -1,
    );

    const paymentId = await createPayment(
      organizationId,
      invoiceId,
      userId,
      "700.00",
    );

    await createAdjustment(
      organizationId,
      paymentId,
      userId,
      "-100.00",
    );

    const result = await duesRepository.getDues(organizationId, {
      status: "all",
    });

    expect(result.summary.total_outstanding).toBe("400.00");

    expect(result.dues).toHaveLength(1);

    expect(result.dues[0].paid_amount).toBe("600.00");
    expect(result.dues[0].outstanding_amount).toBe("400.00");
    expect(result.dues[0].due_status).toBe("overdue");
  });

  test("excludes fully paid and cancelled invoices", async () => {
    const fullyPaidInvoice = await createInvoice(
      organizationId,
      studentId,
      userId,
      "1000.00",
    );

    const cancelledInvoice = await createInvoice(
      organizationId,
      studentId,
      userId,
      "500.00",
      0,
      "cancelled",
    );

    await createPayment(
      organizationId,
      fullyPaidInvoice,
      userId,
      "1000.00",
    );

    expect(fullyPaidInvoice).toBeTruthy();
    expect(cancelledInvoice).toBeTruthy();

    const result = await duesRepository.getDues(organizationId, {
      status: "all",
    });

    expect(result.summary.total_count).toBe(0);
    expect(result.dues).toHaveLength(0);
  });

  test("keeps outstanding invoices visible for inactive students", async () => {
    await pool.query(
      `UPDATE students
       SET is_active = FALSE
       WHERE id = $1 AND organization_id = $2`,
      [studentId, organizationId],
    );

    await createInvoice(
      organizationId,
      studentId,
      userId,
      "750.00",
      -1,
    );

    const result = await duesRepository.getDues(organizationId, {
      status: "all",
    });

    expect(result.dues).toHaveLength(1);
    expect(result.dues[0].student_is_active).toBe(false);
    expect(result.dues[0].outstanding_amount).toBe("750.00");
  });

  test("does not expose another organization's invoices", async () => {
    await createInvoice(
      organizationId,
      studentId,
      userId,
      "1000.00",
      -1,
    );

    await createInvoice(
      otherOrganizationId,
      otherStudentId,
      otherUserId,
      "9000.00",
      -1,
    );

    const result = await duesRepository.getDues(organizationId, {
      status: "all",
    });

    expect(result.dues).toHaveLength(1);
    expect(result.dues[0].student_name).toBe("Dues Test Student");
    expect(result.summary.total_outstanding).toBe("1000.00");
  });

  test("supports search and pagination", async () => {
    const alphaStudent = await createStudent(
      organizationId,
      "Alpha Student",
    );

    const betaStudent = await createStudent(
      organizationId,
      "Beta Student",
    );

    await createInvoice(
      organizationId,
      alphaStudent,
      userId,
      "100.00",
      -1,
    );

    await createInvoice(
      organizationId,
      alphaStudent,
      userId,
      "200.00",
      0,
    );

    await createInvoice(
      organizationId,
      betaStudent,
      userId,
      "300.00",
      1,
    );

    const result = await duesRepository.getDues(organizationId, {
      page: 1,
      limit: 1,
      status: "all",
      search: "Alpha",
    });

    expect(result.dues).toHaveLength(1);

    expect(result.dues[0].student_name).toBe("Alpha Student");

    expect(result.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
    });
  });
});
