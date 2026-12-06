
const env = require("../../config/env");
const createPool = require("./createPool");
const getDatabaseIdentity = require("./databaseIdentity");

function validateDevelopmentDatabase() {
  const developmentUrl = env.DATABASE_URL;

  if (!developmentUrl) {
    throw new Error("DATABASE_URL is required for development migrations");
  }

  const developmentIdentity = getDatabaseIdentity(
    developmentUrl,
    "DATABASE_URL",
  );

  const protectedUrls = [
    ["test", env.TEST_DATABASE_URL],
    ["staging", env.STAGING_DATABASE_URL],
    ["production", env.PRODUCTION_DATABASE_URL],
  ];

  for (const [label, connectionString] of protectedUrls) {
    if (!connectionString) continue;

    const protectedIdentity = getDatabaseIdentity(
      connectionString,
      label,
    );

    if (developmentIdentity === protectedIdentity) {
      throw new Error(
        `Unsafe development database: it matches the ${label} database`,
      );
    }
  }

  return developmentUrl;
}

function createDevelopmentPool(options = {}) {
  const developmentUrl = validateDevelopmentDatabase();

  return createPool(developmentUrl, options);
}

createDevelopmentPool.validate = validateDevelopmentDatabase;

module.exports = createDevelopmentPool;
