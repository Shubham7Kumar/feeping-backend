require("dotenv").config();

const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const DashboardRepository = require("./dashboard.repository");

describe("DashboardRepository PostgreSQL integration", () => {
  let pool;
  let dashboardRepository;

  let organizationId;
  let otherOrganizationId;
  let userId;
  let otherUserId;
  let studentId;
  let otherStudentId;
  let invoiceId;

  beforeAll(() => {
    pool = createTestPool();
    dashboardRepository = new DashboardRepository(pool);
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
        "Dashboard Test Owner",
        `owner-${randomUUID()}@test.local`,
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
      VALUES ($1, $2, $3, $4, CURRENT_DATE, $5, $6)
      RETURNING id`,
      [orgId, student, "Dashboard Test Invoice", amount, status, user],
    );

    return result.rows[0].id;
  }

  async function createPayment(
    orgId,
    invoice,
    user,
    receiptNumber,
    amount,
    receivedAt,
  ) {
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
      VALUES ($1, $2, $3, $4, 'upi', $5, $6, $7, $8)
      RETURNING id`,
      [
        orgId,
        invoice,
        receiptNumber,
        amount,
        receivedAt,
        randomUUID(),
        randomUUID(),
        user,
      ],
    );

    return result.rows[0].id;
  }

  beforeEach(async () => {
    organizationId = await createOrganization("Dashboard Test");
    otherOrganizationId = await createOrganization("Other Dashboard Test");

    userId = await createUser(organizationId);
    otherUserId = await createUser(otherOrganizationId);

    studentId = await createStudent(organizationId, "Dashboard Test Student");

    otherStudentId = await createStudent(
      otherOrganizationId,
      "Other Organization Student",
    );

    invoiceId = await createInvoice(
      organizationId,
      studentId,
      userId,
      "2000.00",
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
        `DELETE FROM whatsapp_messages WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(`DELETE FROM audit_logs WHERE organization_id = $1`, [
        orgId,
      ]);

      await pool.query(`DELETE FROM payments WHERE organization_id = $1`, [
        orgId,
      ]);

      await pool.query(`DELETE FROM fee_invoices WHERE organization_id = $1`, [
        orgId,
      ]);

      await pool.query(`DELETE FROM students WHERE organization_id = $1`, [
        orgId,
      ]);

      await pool.query(`DELETE FROM users WHERE organization_id = $1`, [orgId]);

      await pool.query(
        `DELETE FROM organization_receipt_counters WHERE organization_id = $1`,
        [orgId],
      );

      await pool.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
    }

    organizationId = null;
    otherOrganizationId = null;
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test("calculates student counts, recorded collection and pending fees", async () => {
    const inactiveStudentId = await createStudent(
      organizationId,
      "Inactive Dashboard Student",
    );

    await pool.query(
      `UPDATE students
       SET is_active = FALSE
       WHERE id = $1 AND organization_id = $2`,
      [inactiveStudentId, organizationId],
    );

    const paymentId = await createPayment(
      organizationId,
      invoiceId,
      userId,
      `FP-DASH-${randomUUID()}`,
      "700.00",
      "2026-11-10T10:00:00+05:30",
    );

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
        paymentId,
        "-100.00",
        "correction",
        "Dashboard integration test correction",
        userId,
      ],
    );

    // Another organization's payment must not affect our dashboard.
    const otherInvoiceId = await createInvoice(
      otherOrganizationId,
      otherStudentId,
      otherUserId,
      "5000.00",
    );

    await createPayment(
      otherOrganizationId,
      otherInvoiceId,
      otherUserId,
      `FP-OTHER-${randomUUID()}`,
      "4000.00",
      "2026-11-11T10:00:00+05:30",
    );

    // Cancelled invoices must not contribute to pending fees.
    await createInvoice(
      organizationId,
      studentId,
      userId,
      "9000.00",
      "cancelled",
    );

    const summary = await dashboardRepository.getSummary(organizationId);

    expect(summary.students).toEqual({
      total: 2,
      active: 1,
    });

    expect(summary.fees.collected).toBe("700.00");
    expect(summary.fees.pending).toBe("1300.00");

    expect(summary.recentPayments).toHaveLength(1);
    expect(summary.recentPayments[0].amount).toBe("700.00");
  });

  test("returns all 12 current financial-year months with timezone-aware totals", async () => {
    // April 1, 2026 at 00:15 in India.
    // This is March 31, 2026 at 18:45 UTC.
    await createPayment(
      organizationId,
      invoiceId,
      userId,
      `FP-APR-${randomUUID()}`,
      "100.00",
      "2026-04-01T00:15:00+05:30",
    );

    // March 31, 2027 at 23:45 in India.
    await createPayment(
      organizationId,
      invoiceId,
      userId,
      `FP-MAR-${randomUUID()}`,
      "200.00",
      "2027-03-31T23:45:00+05:30",
    );

    // March 31, 2026 at 23:59 in India.
    // This belongs to the previous financial year.
    await createPayment(
      organizationId,
      invoiceId,
      userId,
      `FP-PREVIOUS-${randomUUID()}`,
      "300.00",
      "2026-03-31T23:59:00+05:30",
    );

    const overview =
      await dashboardRepository.getCollectionOverview(organizationId);

    expect(overview).toHaveLength(12);

    expect(overview[0]).toEqual({
      month: "2026-04",
      label: "Apr",
      collected: "100.00",
    });

    expect(overview[11]).toEqual({
      month: "2027-03",
      label: "Mar",
      collected: "200.00",
    });

    const zeroMonths = overview.filter((month) => month.collected === "0");

    expect(zeroMonths).toHaveLength(10);
  });

  test("does not expose another organization's students or payments", async () => {
    const otherInvoiceId = await createInvoice(
      otherOrganizationId,
      otherStudentId,
      otherUserId,
      "8000.00",
    );

    await createPayment(
      otherOrganizationId,
      otherInvoiceId,
      otherUserId,
      `FP-ISOLATION-${randomUUID()}`,
      "8000.00",
      "2026-11-12T10:00:00+05:30",
    );

    const summary = await dashboardRepository.getSummary(organizationId);

    expect(summary.students.total).toBe(1);
    expect(summary.fees.collected).toBe("0");
    expect(summary.recentPayments).toHaveLength(0);
  });
});
