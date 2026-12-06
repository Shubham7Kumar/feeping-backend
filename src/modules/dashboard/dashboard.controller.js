class DashboardController {
  constructor(dashboardService) {
    this.dashboardService = dashboardService;

    this.getSummary = this.getSummary.bind(this);
  }

  async getSummary(req, res, next) {
    try {
      const summary = await this.dashboardService.getSummary(
        req.user.organizationId,
      );

      return res.status(200).json({
        success: true,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = DashboardController;