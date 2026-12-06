const env = require("../../config/env");
const createPool = require("./createPool");

function getDatabaseIdentity(connectionString, label) {
  let parsed;

  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error(`${label} must be a valid PostgreSQL URL`);
  }

  if (
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !parsed.hostname ||
    !decodeURIComponent(parsed.pathname.slice(1))
  ) {
    throw new Error(`${label} must be a valid PostgreSQL database URL`);
  }

  return [
    parsed.hostname.toLowerCase(),
    parsed.port || "5432",
    decodeURIComponent(parsed.pathname.slice(1)),
  ].join("|");
}

function validateProductionDatabase() {
  const productionUrl = env.PRODUCTION_DATABASE_URL;

  if (!productionUrl) {
    throw new Error(
      "PRODUCTION_DATABASE_URL is required for production migrations",
    );
  }

  const productionIdentity = getDatabaseIdentity(
    productionUrl,
    "PRODUCTION_DATABASE_URL",
  );

  const protectedUrls = [
    ["development", env.DATABASE_URL],
    ["staging", env.STAGING_DATABASE_URL],
    ["test", env.TEST_DATABASE_URL],
  ];

  for (const [label, connectionString] of protectedUrls) {
    if (!connectionString) continue;

    const protectedIdentity = getDatabaseIdentity(
      connectionString,
      label,
    );

    if (productionIdentity === protectedIdentity) {
      throw new Error(
        `Unsafe production database: it matches the ${label} database`,
      );
    }
  }

  return productionUrl;
}

function createProductionPool(options = {}) {
  const productionUrl = validateProductionDatabase();

  // Production connections always use SSL.
  if (options.ssl === false) {
    throw new Error("SSL cannot be disabled for the production database");
  }

  return createPool(productionUrl, options);
}

createProductionPool.validate = validateProductionDatabase;

module.exports = createProductionPool;