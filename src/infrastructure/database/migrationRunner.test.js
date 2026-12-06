
const path = require("path");

const runMigrations = require("./migrationRunner");

function createMockDatabase({
  executed = [],
  queryFailures = {},
  rollbackFailure = false,
  unlockFailure = false,
  poolEndFailure = false,
  releaseFailure = false,
  connectFailure = false,
} = {}) {
  const calls = [];

  const release = jest.fn(() => {
    if (releaseFailure) {
      throw new Error("Client release failed");
    }
  });

  const query = jest.fn(async (sql, params) => {
    calls.push({ sql, params });

    if (sql === "SELECT filename FROM schema_migrations") {
      return {
        rows: executed.map((filename) => ({ filename })),
      };
    }

    if (sql === "ROLLBACK" && rollbackFailure) {
      throw new Error("Rollback failed");
    }

    if (
      sql.includes("pg_advisory_unlock") &&
      unlockFailure
    ) {
      throw new Error("Unlock failed");
    }

    const failure = queryFailures[sql];

    if (failure) {
      throw failure;
    }

    return { rows: [] };
  });

  const client = {
    query,
    release,
  };

  const pool = {
    connect: jest.fn(async () => {
      if (connectFailure) {
        throw new Error("Database connection failed");
      }

      return client;
    }),

    end: jest.fn(async () => {
      if (poolEndFailure) {
        throw new Error("Pool end failed");
      }
    }),
  };

  return {
    pool,
    client,
    query,
    release,
    calls,
  };
}

function createFileSystem(files = {}) {
  return {
    readdirSync: jest.fn(() => Object.keys(files)),

    readFileSync: jest.fn((filePath) => {
      return files[path.basename(filePath)];
    }),
  };
}

describe("runMigrations", () => {
  const migrationsDir = "/fake/migrations";

  let logger;

  beforeEach(() => {
    logger = {
      log: jest.fn(),
      error: jest.fn(),
    };
  });

  test("runs migrations in sorted order and commits each migration", async () => {
    const db = createMockDatabase();

    const fsImpl = createFileSystem({
      "003_third.sql": "SELECT 3;",
      "001_first.sql": "SELECT 1;",
      "002_second.sql": "SELECT 2;",
      "notes.txt": "Not a migration",
    });

    await runMigrations({
      pool: db.pool,
      migrationsDir,
      fsImpl,
      logger,
    });

    const executedSql = db.calls
      .filter((call) =>
        ["SELECT 1;", "SELECT 2;", "SELECT 3;"].includes(
          call.sql,
        ),
      )
      .map((call) => call.sql);

    expect(executedSql).toEqual([
      "SELECT 1;",
      "SELECT 2;",
      "SELECT 3;",
    ]);

    expect(db.query).toHaveBeenCalledWith("COMMIT");
    expect(db.query).toHaveBeenCalledTimes(16);
    expect(db.release).toHaveBeenCalledWith(false);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
    expect(logger.log).toHaveBeenCalledWith(
      "Migrations completed.",
    );
  });

  test("skips already executed migrations", async () => {
    const db = createMockDatabase({
      executed: ["001_first.sql"],
    });

    const fsImpl = createFileSystem({
      "001_first.sql": "SELECT 1;",
      "002_second.sql": "SELECT 2;",
    });

    await runMigrations({
      pool: db.pool,
      migrationsDir,
      fsImpl,
      logger,
    });

    expect(db.query).not.toHaveBeenCalledWith("SELECT 1;");
    expect(db.query).toHaveBeenCalledWith("SELECT 2;");
    expect(logger.log).toHaveBeenCalledWith(
      "Skipping 001_first.sql",
    );
    expect(db.release).toHaveBeenCalledWith(false);
  });

  test("rolls back when migration SQL fails", async () => {
    const migrationError = new Error("Migration SQL failed");

    const db = createMockDatabase({
      queryFailures: {
        "SELECT 1;": migrationError,
      },
    });

    const fsImpl = createFileSystem({
      "001_first.sql": "SELECT 1;",
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl,
        logger,
      }),
    ).rejects.toThrow("Migration SQL failed");

    expect(db.query).toHaveBeenCalledWith("ROLLBACK");
    expect(db.query).not.toHaveBeenCalledWith("COMMIT");
    expect(db.release).toHaveBeenCalledWith(false);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("destroys client when rollback fails", async () => {
    const migrationError = new Error("Migration SQL failed");

    const db = createMockDatabase({
      queryFailures: {
        "SELECT 1;": migrationError,
      },
      rollbackFailure: true,
    });

    const fsImpl = createFileSystem({
      "001_first.sql": "SELECT 1;",
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl,
        logger,
      }),
    ).rejects.toThrow("Migration SQL failed");

    expect(db.query).toHaveBeenCalledWith("ROLLBACK");
    expect(db.release).toHaveBeenCalledWith(true);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      "Rollback failed:",
      "Rollback failed",
    );
  });

  test("destroys client when BEGIN fails", async () => {
    const db = createMockDatabase({
      queryFailures: {
        BEGIN: new Error("BEGIN failed"),
      },
    });

    const fsImpl = createFileSystem({
      "001_first.sql": "SELECT 1;",
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl,
        logger,
      }),
    ).rejects.toThrow("BEGIN failed");

    expect(db.query).not.toHaveBeenCalledWith("ROLLBACK");
    expect(db.release).toHaveBeenCalledWith(true);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("does not unlock when advisory lock acquisition fails", async () => {
    const db = createMockDatabase({
      queryFailures: {
        "SELECT pg_advisory_lock($1)": new Error(
          "Lock acquisition failed",
        ),
      },
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl: createFileSystem(),
        logger,
      }),
    ).rejects.toThrow("Lock acquisition failed");

    expect(
      db.query.mock.calls.some(([sql]) =>
        sql.includes("pg_advisory_unlock"),
      ),
    ).toBe(false);

    expect(db.release).toHaveBeenCalledWith(false);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("preserves migration error when pool shutdown also fails", async () => {
    const db = createMockDatabase({
      queryFailures: {
        "SELECT 1;": new Error("Migration SQL failed"),
      },
      poolEndFailure: true,
    });

    const fsImpl = createFileSystem({
      "001_first.sql": "SELECT 1;",
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl,
        logger,
      }),
    ).rejects.toThrow("Migration SQL failed");

    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("reports pool shutdown failure after successful migrations", async () => {
    const db = createMockDatabase({
      poolEndFailure: true,
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl: createFileSystem(),
        logger,
      }),
    ).rejects.toThrow("Pool end failed");

    expect(db.release).toHaveBeenCalledWith(false);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("destroys client when advisory unlock fails", async () => {
    const db = createMockDatabase({
      unlockFailure: true,
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl: createFileSystem(),
        logger,
      }),
    ).rejects.toThrow("Unlock failed");

    expect(db.release).toHaveBeenCalledWith(true);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      "Advisory unlock failed:",
      "Unlock failed",
    );
  });

  test("attempts pool shutdown when client release fails", async () => {
    const db = createMockDatabase({
      releaseFailure: true,
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl: createFileSystem(),
        logger,
      }),
    ).rejects.toThrow("Client release failed");

    expect(db.release).toHaveBeenCalledWith(false);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("shuts down pool when connection fails", async () => {
    const db = createMockDatabase({
      connectFailure: true,
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl: createFileSystem(),
        logger,
      }),
    ).rejects.toThrow("Database connection failed");

    expect(db.release).not.toHaveBeenCalled();
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });

  test("does not rollback or reuse client when COMMIT fails", async () => {
    const db = createMockDatabase({
      queryFailures: {
        COMMIT: new Error("COMMIT failed"),
      },
    });

    const fsImpl = createFileSystem({
      "001_first.sql": "SELECT 1;",
    });

    await expect(
      runMigrations({
        pool: db.pool,
        migrationsDir,
        fsImpl,
        logger,
      }),
    ).rejects.toThrow("COMMIT failed");

    expect(db.query).toHaveBeenCalledWith("COMMIT");
    expect(db.query).not.toHaveBeenCalledWith("ROLLBACK");

    // No advisory unlock query after the client is marked for destruction.
    expect(
      db.query.mock.calls.some(([sql]) =>
        sql.includes("pg_advisory_unlock"),
      ),
    ).toBe(false);

    expect(db.release).toHaveBeenCalledWith(true);
    expect(db.pool.end).toHaveBeenCalledTimes(1);
  });
});
