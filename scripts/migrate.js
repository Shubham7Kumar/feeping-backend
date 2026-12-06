
const path = require("path");

// Read the migration target before loading environment validation.
const target = process.argv[2];

// Staging migrations must use staging-specific environment validation,
// even when NODE_ENV is production.
if (target === "staging") {
  process.env.FEEPING_RUNTIME_TARGET = "staging";
}

// Load environment variables and validate the active runtime.
require("../src/config/env");

const createStagingPool = require("../src/infrastructure/database/createStagingPool");
const createProductionPool = require("../src/infrastructure/database/createProductionPool");
const createDevelopmentPool = require("../src/infrastructure/database/createDevelopmentPool");
const createTestPool = require("../src/infrastructure/database/createTestPool");

const runMigrations = require("../src/infrastructure/database/migrationRunner");

const MIGRATIONS_DIR = path.join(__dirname, "../migrations");

function createMigrationPool(target) {
  if (target === "development") {
    console.log("Migration target: Neon development database");
    return createDevelopmentPool();
  }

  if (target === "test") {
    console.log("Migration target: Local Docker test database");
    return createTestPool();
  }

  if (target === "staging") {
    console.log("Migration target: Isolated staging database");
    return createStagingPool();
  }

  if (target === "production") {
    console.log("Migration target: Production database");
    return createProductionPool();
  }

  throw new Error(
    "Migration target required. Use: npm run migrate:test, npm run migrate:staging, npm run migrate:production, or npm run migrate development",
  );
}

async function migrate() {
  if (!target) {
    throw new Error(
      "Migration target required. Use: npm run migrate:test, npm run migrate:staging, npm run migrate:production, or npm run migrate development",
    );
  }

  const pool = createMigrationPool(target);

  await runMigrations({
    pool,
    migrationsDir: MIGRATIONS_DIR,
  });
}

if (require.main === module) {
  migrate().catch((error) => {
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  createMigrationPool,
  migrate,
};
