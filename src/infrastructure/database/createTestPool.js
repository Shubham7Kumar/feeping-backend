const createPool = require("./createPool");
const getDatabaseIdentity = require("./databaseIdentity");

function createTestPool() {
  const testUrl = process.env.TEST_DATABASE_URL;

  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL is required");
  }

  const testIdentity = getDatabaseIdentity(testUrl, "TEST_DATABASE_URL");

  const parsedTestUrl = new URL(testUrl);
  const allowedHosts = ["localhost", "127.0.0.1", "::1", "[::1]"];

  if (
    !allowedHosts.includes(parsedTestUrl.hostname.toLowerCase()) ||
    parsedTestUrl.port !== "5433" ||
    decodeURIComponent(parsedTestUrl.pathname.slice(1)) !==
      "feeping_test_db"
  ) {
    throw new Error(
      "Unsafe test database. Only local feeping_test_db on port 5433 is allowed.",
    );
  }

  const protectedUrls = [
    ["DATABASE_URL", process.env.DATABASE_URL],
    ["STAGING_DATABASE_URL", process.env.STAGING_DATABASE_URL],
    ["PRODUCTION_DATABASE_URL", process.env.PRODUCTION_DATABASE_URL],
  ];

  for (const [label, connectionString] of protectedUrls) {
    if (!connectionString) continue;

    const protectedIdentity = getDatabaseIdentity(connectionString, label);

    if (testIdentity === protectedIdentity) {
      throw new Error(
        `Unsafe configuration: TEST_DATABASE_URL matches ${label}`,
      );
    }
  }

  return createPool(testUrl, {
    ssl: false,
    max: 5,
  });
}

module.exports = createTestPool;
