
const errorHandler = require("./errorHandler");

describe("errorHandler", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    req = {};
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    next = jest.fn();

    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("exposes operational 400 errors", () => {
    const error = new Error("Invalid invoice amount");
    error.statusCode = 400;
    error.code = "INVALID_AMOUNT";
    error.isOperational = true;

    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid invoice amount",
      code: "INVALID_AMOUNT",
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  test("hides 500 internal error details", () => {
    const error = new Error("Database password or host leaked");
    error.statusCode = 500;
    error.code = "DATABASE_ERROR";
    error.isOperational = true;

    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Internal server error",
      code: "INTERNAL_ERROR",
    });
    expect(console.error).toHaveBeenCalledWith(error);
  });

  test("hides 503 infrastructure error details", () => {
    const error = new Error("Internal database hostname");
    error.statusCode = 503;
    error.code = "DATABASE_UNAVAILABLE";
    error.isOperational = true;

    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Internal server error",
      code: "INTERNAL_ERROR",
    });
    expect(console.error).toHaveBeenCalledWith(error);
  });

  test("normalizes invalid status codes to 500", () => {
    const error = new Error("Unexpected error");
    error.statusCode = 700;

    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Internal server error",
      code: "INTERNAL_ERROR",
    });
  });

  test("hides non-operational 4xx error messages", () => {
    const error = new Error("Unexpected internal detail");
    error.statusCode = 400;
    error.code = "INTERNAL_DETAIL";

    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Internal server error",
      code: "INTERNAL_ERROR",
    });
  });

  test("defaults unknown errors to 500", () => {
    const error = new Error("Unexpected failure");

    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Internal server error",
      code: "INTERNAL_ERROR",
    });
  });
});
