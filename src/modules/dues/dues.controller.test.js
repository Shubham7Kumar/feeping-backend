const DuesController = require("./dues.controller");

describe("DuesController", () => {
  let duesService;
  let controller;
  let req;
  let res;
  let next;

  beforeEach(() => {
    duesService = {
      getDues: jest.fn(),
    };

    controller = new DuesController(duesService);

    req = {
      user: {
        organizationId: "org-123",
      },
      validatedQuery: {
        page: 1,
        limit: 20,
        status: "all",
      },
    };

    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    next = jest.fn();
  });

  test("returns dues data for authenticated organization", async () => {
    const result = {
      summary: {
        total_count: 2,
        total_outstanding: "1500.00",
      },
      dues: [
        {
          invoice_id: "invoice-123",
          outstanding_amount: "1000.00",
        },
      ],
      pagination: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
      },
    };

    duesService.getDues.mockResolvedValue(result);

    await controller.getDues(req, res, next);

    expect(duesService.getDues).toHaveBeenCalledWith(
      "org-123",
      req.validatedQuery,
    );

    expect(res.status).toHaveBeenCalledWith(200);

    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: result,
    });

    expect(next).not.toHaveBeenCalled();
  });

  test("forwards service errors to error middleware", async () => {
    const error = new Error("Database unavailable");

    duesService.getDues.mockRejectedValue(error);

    await controller.getDues(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
});
