const app = require("./app");
const env = require("./config/env");
const pool = require("./infrastructure/database/pool");

const SHUTDOWN_TIMEOUT_MS = 15_000;
const FORCE_EXIT_TIMEOUT_MS = 5_000;

function startServer({
  appInstance = app,
  serverEnv = env,
  databasePool = pool,
  processRef = process,
  logger = console,
} = {}) {
  const server = appInstance.listen(serverEnv.PORT, "0.0.0.0", () => {
    logger.log(`FeePing API running on port ${serverEnv.PORT}`);
  });

  let shutdownPromise;

  async function shutdown(reason = "UNKNOWN", cause = null) {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      let shutdownError = reason === "SERVER_ERROR" ? cause : null;
      let forceCloseTimer;
      let hardExitTimer;

      logger.log(`Shutting down FeePing API (${reason})...`);

      const closeHttpServer = () =>
        new Promise((resolve, reject) => {
          server.close((error) => {
            if (error && error.code !== "ERR_SERVER_NOT_RUNNING") {
              reject(error);
              return;
            }

            resolve();
          });

          server.closeIdleConnections?.();
        });

      forceCloseTimer = setTimeout(() => {
        logger.error(
          "Graceful shutdown timed out. Closing active HTTP connections.",
        );

        server.closeAllConnections?.();

        hardExitTimer = setTimeout(() => {
          logger.error("Forced shutdown timed out. Exiting process.");

          processRef.exit(1);
        }, FORCE_EXIT_TIMEOUT_MS);

        hardExitTimer.unref?.();
      }, SHUTDOWN_TIMEOUT_MS);

      forceCloseTimer.unref?.();

      try {
        await closeHttpServer();
        logger.log("HTTP server closed.");
      } catch (error) {
        shutdownError = error;

        logger.error("HTTP server shutdown failed:", error.message);

        server.closeAllConnections?.();
      }

      try {
        await databasePool.end();
        logger.log("Database pool closed.");
      } catch (error) {
        shutdownError = shutdownError || error;

        logger.error("Database pool shutdown failed:", error.message);
      } finally {
        clearTimeout(forceCloseTimer);

        if (hardExitTimer) {
          clearTimeout(hardExitTimer);
        }
      }

      processRef.exitCode = shutdownError ? 1 : 0;

      logger.log(
        shutdownError
          ? "FeePing API shutdown completed with errors."
          : "FeePing API shutdown completed successfully.",
      );
    })();

    return shutdownPromise;
  }

  server.on("error", (error) => {
    logger.error("FeePing API server error:", error);
    shutdown("SERVER_ERROR",error);
  });

  processRef.on("SIGINT", () => shutdown("SIGINT"));
  processRef.on("SIGTERM", () => shutdown("SIGTERM"));

  return {
    server,
    shutdown,
  };
}

if (require.main === module) {
  startServer();
}

module.exports = startServer;

/**
 *
 * SIGTERM / SIGINT
Shutdown signal received
🔽
Stop accepting new HTTP connections
🔽
Wait for existing requests
🔽
Close PostgreSQL pool
🔽
Set process exit status
0 = success · 1 = failure


Production consideration: closeAllConnections() active HTTP connections ko terminate karta hai. Isliye ye normal shutdown ka first step nahi, timeout fallback hai. WebSocket/upgraded connections ke liye separate lifecycle handling ki zaroorat ho sakti hai.
 */
