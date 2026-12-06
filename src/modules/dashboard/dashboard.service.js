const AppError = require("../../shared/errors/AppError");

class DashboardService {
  constructor(dashboardRepository) {
    this.dashboardRepository = dashboardRepository;
  }

  async getSummary(organizationId) {
    if (!organizationId) {
      throw new AppError(
        "Organization context is required",
        401,
        "ORGANIZATION_CONTEXT_REQUIRED",
      );
    }

    return this.dashboardRepository.getSummary(organizationId);
  }
}

module.exports = DashboardService;