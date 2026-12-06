
jest.mock("../../config/env", () => ({
  DATABASE_URL: undefined,
  TEST_DATABASE_URL: undefined,
  STAGING_DATABASE_URL: undefined,
  PRODUCTION_DATABASE_URL: undefined,
}));

jest.mock("./createPool", () => jest.fn(() => ({ mocked: true })));

const env = require("../../config/env");
const createPool = require("./createPool");
const createDevelopmentPool = require("./createDevelopmentPool");

describe("createDevelopmentPool database isolation", () => {
  const developmentUrl =
    "postgresql://user:password@localhost:5432/feeping_dev";

  beforeEach(() => {
    env.DATABASE_URL = developmentUrl;

    env.TEST_DATABASE_URL =
      "postgresql://user:password@localhost:5433/feeping_test_db";

    env.STAGING_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_staging";

    env.PRODUCTION_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping_production";

    jest.clearAllMocks();
  });

  test("rejects missing development database URL", () => {
    env.DATABASE_URL = undefined;

    expect(() => createDevelopmentPool.validate()).toThrow(
      "DATABASE_URL is required",
    );
  });

  test("rejects development URL matching test database", () => {
    env.DATABASE_URL = env.TEST_DATABASE_URL;

    expect(() => createDevelopmentPool.validate()).toThrow(
      "matches the test database",
    );
  });

  test("rejects development URL matching staging database", () => {
    env.DATABASE_URL = env.STAGING_DATABASE_URL;

    expect(() => createDevelopmentPool.validate()).toThrow(
      "matches the staging database",
    );
  });

  test("rejects development URL matching production database", () => {
    env.DATABASE_URL = env.PRODUCTION_DATABASE_URL;

    expect(() => createDevelopmentPool.validate()).toThrow(
      "matches the production database",
    );
  });

  test("normalizes encoded database names before comparison", () => {
    env.PRODUCTION_DATABASE_URL =
      "postgresql://user:password@localhost:5432/feeping%5Fdev";

    expect(() => createDevelopmentPool.validate()).toThrow(
      "matches the production database",
    );
  });

  test("creates pool for a distinct development database", () => {
    const pool = createDevelopmentPool();

    expect(pool).toEqual({ mocked: true });
    expect(createPool).toHaveBeenCalledWith(developmentUrl, {});
  });

  test("forwards pool options", () => {
    const options = { max: 3 };

    createDevelopmentPool(options);

    expect(createPool).toHaveBeenCalledWith(developmentUrl, options);
  });
});
