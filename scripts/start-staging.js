
require("dotenv").config();

const createStagingPool = require(
  "../src/infrastructure/database/createStagingPool"
);

const target = process.argv[2];

if (!["api", "worker"].includes(target)) {
  throw new Error("Usage: node scripts/start-staging.js api|worker");
}

// Validate staging URL against production, development and test DBs.
// This validation does not open a database connection.
createStagingPool.validate();

// Explicitly mark this process as staging before importing application code.
process.env.FEEPING_RUNTIME_TARGET = "staging";

// Never send real WhatsApp messages from staging.
process.env.WHATSAPP_PROVIDER = "mock";

if (target === "api") {
  process.env.PORT = "5001";

  console.log("Starting FeePing STAGING API on port 5001...");

  const startServer = require("../src/server");
  startServer();
} else {
  console.log("Starting FeePing STAGING Worker...");

  require("../src/worker");
}
