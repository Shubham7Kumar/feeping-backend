
const TransactionManager = require("./TransactionManager");

describe("TransactionManager", () => {
  let pool;
  let client;
  let transactionManager;

  beforeEach(() => {
    client = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };

    pool = {
      connect: jest.fn().mockResolvedValue(client),
    };

    transactionManager = new TransactionManager(pool);
  });

  test("commits and releases a successful transaction", async () => {
    const callback = jest.fn().mockResolvedValue("success");

    const result = await transactionManager.execute(callback);

    expect(result).toBe("success");
    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["COMMIT"],
    ]);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  test("destroys the client when BEGIN fails", async () => {
    const beginError = new Error("BEGIN failed");

    client.query.mockRejectedValueOnce(beginError);

    await expect(
      transactionManager.execute(jest.fn()),
    ).rejects.toBe(beginError);

    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(true);
  });

  test("rolls back and reuses the client when callback fails", async () => {
    const callbackError = new Error("Business operation failed");

    await expect(
      transactionManager.execute(async () => {
        throw callbackError;
      }),
    ).rejects.toBe(callbackError);

    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["ROLLBACK"],
    ]);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  test("destroys the client when rollback fails", async () => {
    const callbackError = new Error("Business operation failed");
    const rollbackError = new Error("ROLLBACK failed");

    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(rollbackError);

    const consoleError = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      await expect(
        transactionManager.execute(async () => {
          throw callbackError;
        }),
      ).rejects.toBe(callbackError);

      expect(client.release).toHaveBeenCalledWith(true);
      expect(consoleError).toHaveBeenCalledWith(
        "Transaction rollback failed:",
        rollbackError,
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  test("destroys the client when COMMIT fails without attempting rollback", async () => {
    const commitError = new Error("COMMIT failed");

    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(commitError);

    await expect(
      transactionManager.execute(async () => "result"),
    ).rejects.toBe(commitError);

    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["COMMIT"],
    ]);
    expect(client.release).toHaveBeenCalledWith(true);
  });
});
