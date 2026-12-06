
jest.mock("./createPool", () => jest.fn(() => ({ mocked: true })));

const createPool = require("./createPool");
const createStagingPool = require("./createStagingPool");

describe("createStagingPool database isolation", () => {
  const originalEnv = { ...process.env };

  const stagingUrl =
    "postgresql://user:password@localhost:5432/feeping_staging";

  beforeEach(() => {
    process.env.STAGING_DATABASE_URL = stagingUrl;
    process.env.DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_dev";
    process.env.PRODUCTION_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_production";
    process.env.TEST_DATABASE_URL =
      "postgresql://user:password@localhost:5433/feeping_test_db";

    jest.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("rejects missing staging database URL", () => {
    delete process.env.STAGING_DATABASE_URL;

    expect(() => createStagingPool.validate()).toThrow(
      "STAGING_DATABASE_URL is required",
    );
  });

  test("rejects staging URL matching production database", () => {
    process.env.STAGING_DATABASE_URL =
      process.env.PRODUCTION_DATABASE_URL;

    expect(() => createStagingPool.validate()).toThrow(
      "matches the production database",
    );
  });

  test("rejects staging URL matching development database", () => {
    process.env.STAGING_DATABASE_URL = process.env.DATABASE_URL;

    expect(() => createStagingPool.validate()).toThrow(
      "matches the development database",
    );
  });

  test("rejects staging URL matching test database", () => {
    process.env.STAGING_DATABASE_URL = process.env.TEST_DATABASE_URL;

    expect(() => createStagingPool.validate()).toThrow(
      "matches the test database",
    );
  });

  test("normalizes encoded database names before comparison", () => {
    process.env.STAGING_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping%5Fproduction";

    expect(() => createStagingPool.validate()).toThrow(
      "matches the production database",
    );
  });

  test("creates pool for a distinct staging database", () => {
    const pool = createStagingPool();

    expect(pool).toEqual({ mocked: true });
    expect(createPool).toHaveBeenCalledWith(stagingUrl, {});
  });
});
