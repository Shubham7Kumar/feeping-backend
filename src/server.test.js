const EventEmitter = require("events");

jest.mock("./app", () => ({}));
jest.mock("./config/env", () => ({ PORT: 5000 }));
jest.mock("./infrastructure/database/pool", () => ({
  end: jest.fn(),
}));

const startServer = require("./server");

function createMockServer() {
  const server = new EventEmitter();

  server.close = jest.fn((callback) => {
    callback();
  });

  server.closeIdleConnections = jest.fn();
  server.closeAllConnections = jest.fn();

  return server;
}

function createMockProcess() {
  const processRef = new EventEmitter();
  processRef.exitCode = 0;
  processRef.exit = jest.fn();

  return processRef;
}

function createSetup({ poolEnd } = {}) {
  const server = createMockServer();
  const processRef = createMockProcess();

  const databasePool = {
    end: jest.fn().mockImplementation(poolEnd || (() => Promise.resolve())),
  };

  const logger = {
    log: jest.fn(),
    error: jest.fn(),
  };

  const appInstance = {
    listen: jest.fn(() => server),
  };

  const result = startServer({
    appInstance,
    serverEnv: { PORT: 5000 },
    databasePool,
    processRef,
    logger,
  });

  return {
    ...result,
    server,
    processRef,
    databasePool,
    logger,
    appInstance,
  };
}

describe("FeePing API server lifecycle", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("starts HTTP server with configured port", () => {
    const setup = createSetup();

    expect(setup.appInstance.listen).toHaveBeenCalledWith(
      5000,
      "0.0.0.0",
      expect.any(Function),
    );

    expect(setup.server).toBeDefined();
  });

  test("closes HTTP server before database pool", async () => {
    const setup = createSetup();

    await setup.shutdown("TEST");

    expect(setup.server.close).toHaveBeenCalledTimes(1);
    expect(setup.server.closeIdleConnections).toHaveBeenCalledTimes(1);

    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
    expect(setup.processRef.exitCode).toBe(0);
  });

  test("handles SIGTERM", async () => {
    const setup = createSetup();

    setup.processRef.emit("SIGTERM");

    await setup.shutdown("SECOND_CALL");

    expect(setup.server.close).toHaveBeenCalledTimes(1);
    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
  });

  test("handles SIGINT", async () => {
    const setup = createSetup();

    setup.processRef.emit("SIGINT");

    await setup.shutdown("SECOND_CALL");

    expect(setup.server.close).toHaveBeenCalledTimes(1);
    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
  });

  test("does not close resources twice for repeated signals", async () => {
    const setup = createSetup();

    setup.processRef.emit("SIGTERM");
    setup.processRef.emit("SIGINT");

    await setup.shutdown();

    expect(setup.server.close).toHaveBeenCalledTimes(1);
    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
  });

  test("sets failure exit code when database pool shutdown fails", async () => {
    const setup = createSetup({
      poolEnd: async () => {
        throw new Error("Pool shutdown failed");
      },
    });

    await setup.shutdown("TEST");

    expect(setup.processRef.exitCode).toBe(1);
    expect(setup.logger.error).toHaveBeenCalledWith(
      "Database pool shutdown failed:",
      "Pool shutdown failed",
    );
  });

  test("handles HTTP server close failure and still closes database pool", async () => {
    const setup = createSetup();

    setup.server.close.mockImplementation((callback) => {
      callback(new Error("HTTP close failed"));
    });

    await setup.shutdown("TEST");

    expect(setup.server.closeAllConnections).toHaveBeenCalledTimes(1);

    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
    expect(setup.processRef.exitCode).toBe(1);
  });

  test("sets failure exit code when server emits an error", async () => {
    const setup = createSetup();

    setup.server.emit("error", new Error("Server failed"));

    await setup.shutdown();

    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
    expect(setup.processRef.exitCode).toBe(1);

    expect(setup.logger.error).toHaveBeenCalledWith(
      "FeePing API server error:",
      expect.objectContaining({
        message: "Server failed",
      }),
    );
  });

  test("sets failure exit code when server emits an error", async () => {
    const setup = createSetup();

    setup.server.emit("error", new Error("Server failed"));

    await setup.shutdown();

    expect(setup.databasePool.end).toHaveBeenCalledTimes(1);
    expect(setup.processRef.exitCode).toBe(1);

    expect(setup.logger.error).toHaveBeenCalledWith(
      "FeePing API server error:",
      expect.objectContaining({
        message: "Server failed",
      }),
    );
  });
});
