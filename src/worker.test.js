describe("Worker disabled startup", () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    jest.restoreAllMocks();

    jest.dontMock("./config/env");
    jest.dontMock("./container");
  });

  test("does not import the database container when provider is disabled", () => {
    jest.resetModules();

    jest.doMock("./config/env", () => ({
      WHATSAPP_PROVIDER: "disabled",
    }));

    const containerFactory = jest.fn(() => {
      throw new Error("Database container must not be imported");
    });

    jest.doMock("./container", containerFactory);

    const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});

    jest.isolateModules(() => {
      require("./worker");
    });

    expect(containerFactory).not.toHaveBeenCalled();

    expect(logSpy).toHaveBeenCalledWith(
      "FeePing Worker is disabled. Outbox messages will remain queued.",
    );
  });
});
