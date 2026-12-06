
const env = require("../../config/env");

function createRuntimePool() {
  if (env.FEEPING_RUNTIME_TARGET === "staging") {
    const createStagingPool = require("./createStagingPool");
    return createStagingPool();
  }

  if (env.NODE_ENV === "production") {
    const createProductionPool = require("./createProductionPool");
    return createProductionPool();
  }

  if (env.NODE_ENV === "development") {
    const createDevelopmentPool = require("./createDevelopmentPool");
    return createDevelopmentPool();
  }

  if (env.NODE_ENV === "test") {
    const createTestPool = require("./createTestPool");
    return createTestPool();
  }

  throw new Error(
    `Unsupported database runtime: ${env.NODE_ENV}`,
  );
}

module.exports = createRuntimePool();
