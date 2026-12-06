class PaymentController {
  constructor(paymentService) {
    this.paymentService = paymentService;
  }

  async create(req, res, next) {
    try {
      const result = await this.paymentService.recordPayment(
        req.validatedBody,
        req.user,
        req.get("Idempotency-Key"),
      );

      return res.status(result.alreadyProcessed ? 200 : 201).json({
        success: true,
        message: result.alreadyProcessed
          ? "Payment already recorded"
          : "Payment recorded successfully",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  async getReceipt(req, res, next) {
    try {
      const result = await this.paymentService.getReceipt(
        req.params.paymentId,
        req.user,
      );

      return res.status(200).json({
        success: true,
        message: "Payment receipt retrieved successfully",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }


  async list(req, res, next) {
    try {
      const result = await this.paymentService.listPayments(
        req.validatedQuery,
        req.user,
      );

      return res.status(200).json({
        success: true,
        message: "Payment history retrieved successfully",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

}

module.exports = PaymentController;
