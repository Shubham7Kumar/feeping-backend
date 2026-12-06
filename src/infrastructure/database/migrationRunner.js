
const fs = require("fs");
const path = require("path");

const DEFAULT_LOCK_KEY = 746501;

async function runMigrations({
  pool,
  migrationsDir,
  fsImpl = fs,
  logger = console,
  lockKey = DEFAULT_LOCK_KEY,
}) {
  if (!pool || typeof pool.connect !== "function") {
    throw new Error("A valid database pool is required");
  }

  if (!migrationsDir) {
    throw new Error("Migrations directory is required");
  }

  let client;
  let lockAcquired = false;
  let destroyClient = false;
  let failure;

  try {
    client = await pool.connect();

    // Prevent concurrent migration runners.
    await client.query("SELECT pg_advisory_lock($1)", [lockKey]);
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id BIGSERIAL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL UNIQUE,
        executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const files = fsImpl
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith(".sql"))
      .sort();

    const result = await client.query(
      "SELECT filename FROM schema_migrations",
    );

    const executed = new Set(
      result.rows.map((row) => row.filename),
    );

    for (const filename of files) {
      if (executed.has(filename)) {
        logger.log(`Skipping ${filename}`);
        continue;
      }

      const filePath = path.join(migrationsDir, filename);
      const sql = fsImpl.readFileSync(filePath, "utf8");

      logger.log(`Running ${filename}`);

      // BEGIN failure leaves transaction state uncertain.
      try {
        await client.query("BEGIN");
      } catch (error) {
        destroyClient = true;
        throw error;
      }

      // Execute migration SQL and record it atomically.
      try {
        await client.query(sql);

        await client.query(
          `INSERT INTO schema_migrations (filename)
           VALUES ($1)`,
          [filename],
        );
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          destroyClient = true;
          logger.error(
            "Rollback failed:",
            rollbackError.message,
          );
        }

        throw error;
      }

      // COMMIT failure can have an ambiguous outcome.
      // Never attempt another query on this connection.
      try {
        await client.query("COMMIT");
      } catch (error) {
        destroyClient = true;
        throw error;
      }

      logger.log(`Completed ${filename}`);
    }

    logger.log("Migrations completed.");
  } catch (error) {
    failure = error;
  } finally {
    // A destroyed connection releases its session-level advisory lock.
    // Do not issue another query on a connection marked for destruction.
    if (client && lockAcquired && !destroyClient) {
      try {
        await client.query(
          "SELECT pg_advisory_unlock($1)",
          [lockKey],
        );
      } catch (error) {
        destroyClient = true;
        logger.error(
          "Advisory unlock failed:",
          error.message,
        );

        if (!failure) {
          failure = error;
        }
      }
    }

    if (client) {
      try {
        client.release(destroyClient);
      } catch (error) {
        logger.error(
          "Client release failed:",
          error.message,
        );

        if (!failure) {
          failure = error;
        }
      }
    }

    try {
      await pool.end();
    } catch (error) {
      logger.error(
        "Pool shutdown failed:",
        error.message,
      );

      if (!failure) {
        failure = error;
      }
    }
  }

  if (failure) {
    throw failure;
  }
}

module.exports = runMigrations;
