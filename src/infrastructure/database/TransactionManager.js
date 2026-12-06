
class TransactionManager {
  constructor(pool) {
    this.pool = pool;
  }

  async execute(callback) {
    const client = await this.pool.connect();
    let destroyClient = false;

    try {
      // Phase 1: Begin transaction.
      try {
        await client.query("BEGIN");
      } catch (error) {
        // Transaction state is uncertain. Do not reuse this connection.
        destroyClient = true;
        throw error;
      }

      // Phase 2: Execute business operation.
      let result;

      try {
        result = await callback(client);
      } catch (error) {
        // Business operation failed. Roll back before reusing the client.
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          destroyClient = true;
          console.error("Transaction rollback failed:", rollbackError);
        }

        throw error;
      }

      // Phase 3: Commit transaction.
      try {
        await client.query("COMMIT");
      } catch (error) {
        // Commit outcome may be uncertain. Never reuse this connection.
        destroyClient = true;
        throw error;
      }

      return result;
    } finally {
      client.release(destroyClient);
    }
  }
}

module.exports = TransactionManager;
