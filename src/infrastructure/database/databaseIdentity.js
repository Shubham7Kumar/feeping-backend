
function getDatabaseIdentity(connectionString, label) {
  let parsed;

  try {
    parsed = new URL(connectionString);

    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      !parsed.hostname
    ) {
      throw new Error();
    }

    const database = decodeURIComponent(parsed.pathname.slice(1));

    if (!database) {
      throw new Error();
    }

    return [
      parsed.hostname.toLowerCase(),
      parsed.port || "5432",
      database,
    ].join("|");
  } catch {
    throw new Error(
      `${label} must be a valid PostgreSQL database URL`,
    );
  }
}

module.exports = getDatabaseIdentity;
