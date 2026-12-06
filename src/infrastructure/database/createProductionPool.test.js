
jest.mock("../../config/env", () => ({
  PRODUCTION_DATABASE_URL: undefined,
  DATABASE_URL: undefined,
  STAGING_DATABASE_URL: undefined,
  TEST_DATABASE_URL: undefined,
}));

jest.mock("./createPool", () => jest.fn(() => ({ mocked: true })));

const env = require("../../config/env");
const createPool = require("./createPool");
const createProductionPool = require("./createProductionPool");

describe("createProductionPool database isolation", () => {
  const productionUrl =
    "postgresql://user:password@localhost:5432/feeping_production";

  beforeEach(() => {
    env.PRODUCTION_DATABASE_URL = productionUrl;
    env.DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_dev";
    env.STAGING_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_staging";
    env.TEST_DATABASE_URL =
      "postgresql://user:password@localhost:5433/feeping_test_db";

    jest.clearAllMocks();
  });

  test("rejects missing production database URL", () => {
    env.PRODUCTION_DATABASE_URL = undefined;

    expect(() => createProductionPool.validate()).toThrow(
      "PRODUCTION_DATABASE_URL is required",
    );
  });

  test("rejects production URL matching development database", () => {
    env.PRODUCTION_DATABASE_URL = env.DATABASE_URL;

    expect(() => createProductionPool.validate()).toThrow(
      "matches the development database",
    );
  });

  test("rejects production URL matching staging database", () => {
    env.PRODUCTION_DATABASE_URL = env.STAGING_DATABASE_URL;

    expect(() => createProductionPool.validate()).toThrow(
      "matches the staging database",
    );
  });

  test("rejects production URL matching test database", () => {
    env.PRODUCTION_DATABASE_URL = env.TEST_DATABASE_URL;

    expect(() => createProductionPool.validate()).toThrow(
      "matches the test database",
    );
  });

  test("normalizes encoded database names before comparison", () => {
    env.DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_production";

    env.PRODUCTION_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping%5Fproduction";

    expect(() => createProductionPool.validate()).toThrow(
      "matches the development database",
    );
  });

  test("creates pool for a distinct production database", () => {
    const pool = createProductionPool();

    expect(pool).toEqual({ mocked: true });
    expect(createPool).toHaveBeenCalledWith(productionUrl, {});
  });

  test("rejects disabling SSL", () => {
    expect(() => createProductionPool({ ssl: false })).toThrow(
      "SSL cannot be disabled",
    );

    expect(createPool).not.toHaveBeenCalled();
  });

  test("allows SSL and forwards pool options", () => {
    const options = { ssl: true, max: 5 };

    createProductionPool(options);

    expect(createPool).toHaveBeenCalledWith(productionUrl, options);
  });
});
