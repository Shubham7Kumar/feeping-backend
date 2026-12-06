
jest.mock("../../config/env", () => ({
  NODE_ENV: "development",
  FEEPING_RUNTIME_TARGET: undefined,
}));

jest.mock("./createDevelopmentPool", () =>
  jest.fn(() => ({ name: "development-pool" })),
);

jest.mock("./createProductionPool", () =>
  jest.fn(() => ({ name: "production-pool" })),
);

jest.mock("./createStagingPool", () =>
  jest.fn(() => ({ name: "staging-pool" })),
);

jest.mock("./createTestPool", () =>
  jest.fn(() => ({ name: "test-pool" })),
);

function loadPool({ nodeEnv, runtimeTarget } = {}) {
  jest.resetModules();

  const env = require("../../config/env");

  env.NODE_ENV = nodeEnv || "development";
  env.FEEPING_RUNTIME_TARGET = runtimeTarget;

  const factories = {
    development: require("./createDevelopmentPool"),
    production: require("./createProductionPool"),
    staging: require("./createStagingPool"),
    test: require("./createTestPool"),
  };

  const pool = require("./pool");

  return { pool, factories };
}

describe("runtime database pool selection", () => {
  test("selects development pool in development", () => {
    const { pool, factories } = loadPool({
      nodeEnv: "development",
    });

    expect(pool).toEqual({ name: "development-pool" });
    expect(factories.development).toHaveBeenCalledTimes(1);
  });

  test("selects production pool in production", () => {
    const { pool, factories } = loadPool({
      nodeEnv: "production",
    });

    expect(pool).toEqual({ name: "production-pool" });
    expect(factories.production).toHaveBeenCalledTimes(1);
  });

  test("selects staging pool when staging runtime target is set", () => {
    const { pool, factories } = loadPool({
      nodeEnv: "production",
      runtimeTarget: "staging",
    });

    expect(pool).toEqual({ name: "staging-pool" });
    expect(factories.staging).toHaveBeenCalledTimes(1);
    expect(factories.production).not.toHaveBeenCalled();
  });

  test("selects restricted test pool in test environment", () => {
    const { pool, factories } = loadPool({
      nodeEnv: "test",
    });

    expect(pool).toEqual({ name: "test-pool" });
    expect(factories.test).toHaveBeenCalledTimes(1);
  });
});
