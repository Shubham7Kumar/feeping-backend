jest.mock("./createPool", () => jest.fn(() => ({ mocked: true })));

const createPool = require("./createPool");
const createTestPool = require("./createTestPool");

describe("createTestPool database isolation", () => {
  const originalEnv = { ...process.env };

  const testUrl = "postgresql://user:password@localhost:5433/feeping_test_db";

  beforeEach(() => {
    process.env.TEST_DATABASE_URL = testUrl;

    process.env.DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_dev";

    process.env.STAGING_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_staging";

    process.env.PRODUCTION_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_production";

    jest.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("rejects missing test database URL", () => {
    delete process.env.TEST_DATABASE_URL;

    expect(() => createTestPool()).toThrow("TEST_DATABASE_URL is required");
  });

  test("rejects non-PostgreSQL URL", () => {
    process.env.TEST_DATABASE_URL =
      "mysql://user:password@localhost:5433/feeping_test_db";

    expect(() => createTestPool()).toThrow(
      "must be a valid PostgreSQL database URL",
    );
  });

  test("rejects remote database host", () => {
    process.env.TEST_DATABASE_URL =
      "postgresql://user:password@db.example.com:5433/feeping_test_db";

    expect(() => createTestPool()).toThrow("Unsafe test database");
  });

  test("rejects incorrect port", () => {
    process.env.TEST_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_test_db";

    expect(() => createTestPool()).toThrow("Unsafe test database");
  });

  test("rejects incorrect database name", () => {
    process.env.TEST_DATABASE_URL =
      "postgresql://user:password@localhost:5433/feeping_dev";

    expect(() => createTestPool()).toThrow("Unsafe test database");
  });

  test("rejects database matching development database", () => {
    process.env.DATABASE_URL = testUrl;

    expect(() => createTestPool()).toThrow("matches DATABASE_URL");
  });

  test("rejects database matching staging database", () => {
    process.env.STAGING_DATABASE_URL = testUrl;

    expect(() => createTestPool()).toThrow("matches STAGING_DATABASE_URL");
  });

  test("rejects database matching production database", () => {
    process.env.PRODUCTION_DATABASE_URL = testUrl;

    expect(() => createTestPool()).toThrow("matches PRODUCTION_DATABASE_URL");
  });

  test("allows valid local test database and creates restricted pool", () => {
    const pool = createTestPool();

    expect(pool).toEqual({ mocked: true });

    expect(createPool).toHaveBeenCalledWith(testUrl, {
      ssl: false,
      max: 5,
    });
  });

  test("allows IPv4 loopback", () => {
    process.env.TEST_DATABASE_URL =
      "postgresql://user:password@127.0.0.1:5433/feeping_test_db";

    expect(() => createTestPool()).not.toThrow();
  });

  test("allows IPv6 loopback", () => {
    process.env.TEST_DATABASE_URL =
      "postgresql://user:password@[::1]:5433/feeping_test_db";

    expect(() => createTestPool()).not.toThrow();
  });
});
