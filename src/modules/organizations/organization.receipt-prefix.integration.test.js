
require("dotenv").config();

const { randomUUID } = require("crypto");
const createTestPool = require("../../infrastructure/database/createTestPool");
const PaymentRepository = require("../payments/payment.repository");

describe("Organization receipt prefix - PostgreSQL integration", () => {
  let pool;
  let paymentRepository;
  let organizationIds = [];

  beforeAll(() => {
    pool = createTestPool();
    paymentRepository = new PaymentRepository(pool);
  });

  beforeEach(() => {
    organizationIds = [];
  });

  afterEach(async () => {
    if (organizationIds.length > 0) {
      await pool.query(
        `DELETE FROM organization_receipt_counters
         WHERE organization_id = ANY($1::uuid[])`,
        [organizationIds],
      );

      await pool.query(
        `DELETE FROM organizations
         WHERE id = ANY($1::uuid[])`,
        [organizationIds],
      );
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  async function createOrganization(name) {
    const result = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id, name, receipt_prefix`,
      [name],
    );

    const organization = result.rows[0];
    organizationIds.push(organization.id);

    return organization;
  }

  test.each([
    ["Bright Future Academy", "BFA"],
    ["Sunrise Coaching Centre", "SCC"],
    ["Apex Classes", "AC"],
    ["Academy", "ACA"],
  ])(
    "generates the correct prefix for %s",
    async (name, expectedPrefix) => {
      const organization = await createOrganization(name);

      expect(organization.receipt_prefix).toBe(expectedPrefix);
    },
  );

  test("keeps the original prefix when organization name changes", async () => {
    const organization = await createOrganization("Bright Future Academy");

    await pool.query(
      `UPDATE organizations
       SET name = $1
       WHERE id = $2`,
      ["Sunrise Coaching Centre", organization.id],
    );

    const result = await pool.query(
      `SELECT name, receipt_prefix
       FROM organizations
       WHERE id = $1`,
      [organization.id],
    );

    expect(result.rows[0].name).toBe("Sunrise Coaching Centre");
    expect(result.rows[0].receipt_prefix).toBe("BFA");
  });

  test("generates sequential receipt numbers for the same organization", async () => {
    const organization = await createOrganization("Bright Future Academy");

    const firstReceipt = await paymentRepository.generateReceiptNumber(
      organization.id,
      pool,
    );

    const secondReceipt = await paymentRepository.generateReceiptNumber(
      organization.id,
      pool,
    );

    expect(firstReceipt).toBe("BFA-000001");
    expect(secondReceipt).toBe("BFA-000002");
  });

  test("maintains independent receipt counters for different organizations", async () => {
    const firstOrganization = await createOrganization(
      `Bright Future Academy`,
    );

    const secondOrganization = await createOrganization(
      `Sunrise Coaching Centre`,
    );

    const firstReceipt = await paymentRepository.generateReceiptNumber(
      firstOrganization.id,
      pool,
    );

    const secondReceipt = await paymentRepository.generateReceiptNumber(
      secondOrganization.id,
      pool,
    );

    const nextFirstReceipt = await paymentRepository.generateReceiptNumber(
      firstOrganization.id,
      pool,
    );

    expect(firstReceipt).toBe("BFA-000001");
    expect(secondReceipt).toBe("SCC-000001");
    expect(nextFirstReceipt).toBe("BFA-000002");
  });
});
