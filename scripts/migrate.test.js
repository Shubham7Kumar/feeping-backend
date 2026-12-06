
function loadMigrationScript({ target, nodeEnv }) {
  const originalArgv = process.argv;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalRuntimeTarget = process.env.FEEPING_RUNTIME_TARGET;

  jest.resetModules();

  let mockObservedRuntimeTarget;

  process.env.NODE_ENV = nodeEnv;
  delete process.env.FEEPING_RUNTIME_TARGET;
  process.argv = [...originalArgv.slice(0, 2), target];

  jest.doMock("../src/config/env", () => {
    mockObservedRuntimeTarget = process.env.FEEPING_RUNTIME_TARGET;

    return {
      NODE_ENV: nodeEnv,
      FEEPING_RUNTIME_TARGET: mockObservedRuntimeTarget,
    };
  });

  jest.doMock(
    "../src/infrastructure/database/createStagingPool",
    () => jest.fn(() => ({ name: "staging-pool" })),
  );

  jest.doMock(
    "../src/infrastructure/database/createProductionPool",
    () => jest.fn(() => ({ name: "production-pool" })),
  );

  jest.doMock(
    "../src/infrastructure/database/createDevelopmentPool",
    () => jest.fn(() => ({ name: "development-pool" })),
  );

  jest.doMock(
    "../src/infrastructure/database/createTestPool",
    () => jest.fn(() => ({ name: "test-pool" })),
  );

  jest.doMock(
    "../src/infrastructure/database/migrationRunner",
    () => jest.fn(),
  );

  try {
    const script = require("./migrate");

    return {
      script,
      observedRuntimeTarget: mockObservedRuntimeTarget,
      factories: {
        staging: require("../src/infrastructure/database/createStagingPool"),
        production: require("../src/infrastructure/database/createProductionPool"),
        development: require("../src/infrastructure/database/createDevelopmentPool"),
        test: require("../src/infrastructure/database/createTestPool"),
      },
    };
  } finally {
    process.argv = originalArgv;

    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }

    if (originalRuntimeTarget === undefined) {
      delete process.env.FEEPING_RUNTIME_TARGET;
    } else {
      process.env.FEEPING_RUNTIME_TARGET = originalRuntimeTarget;
    }
  }
}

describe("migration CLI target selection", () => {
  test("sets staging runtime target before loading environment configuration", () => {
    const { script, observedRuntimeTarget, factories } =
      loadMigrationScript({
        target: "staging",
        nodeEnv: "production",
      });

    expect(observedRuntimeTarget).toBe("staging");

    expect(script.createMigrationPool("staging")).toEqual({
      name: "staging-pool",
    });

    expect(factories.staging).toHaveBeenCalledTimes(1);
    expect(factories.production).not.toHaveBeenCalled();
  });

  test("uses production pool for production migrations", () => {
    const { script, observedRuntimeTarget, factories } =
      loadMigrationScript({
        target: "production",
        nodeEnv: "production",
      });

    expect(observedRuntimeTarget).toBeUndefined();

    expect(script.createMigrationPool("production")).toEqual({
      name: "production-pool",
    });

    expect(factories.production).toHaveBeenCalledTimes(1);
    expect(factories.staging).not.toHaveBeenCalled();
  });

  test("uses development pool for development migrations", () => {
    const { script, observedRuntimeTarget, factories } =
      loadMigrationScript({
        target: "development",
        nodeEnv: "development",
      });

    expect(observedRuntimeTarget).toBeUndefined();

    expect(script.createMigrationPool("development")).toEqual({
      name: "development-pool",
    });

    expect(factories.development).toHaveBeenCalledTimes(1);
    expect(factories.production).not.toHaveBeenCalled();
  });
});
