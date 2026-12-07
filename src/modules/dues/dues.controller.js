
class DuesController {
  constructor(duesService) {
    this.duesService = duesService;

    this.getDues = this.getDues.bind(this);
  }

  async getDues(req, res, next) {
    try {
      const result = await this.duesService.getDues(
        req.user.organizationId,
        req.validatedQuery,
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = DuesController;
