
const AppError = require("../../shared/errors/AppError");

class DuesService {
  constructor(duesRepository) {
    this.duesRepository = duesRepository;
  }

  async getDues(organizationId, filters) {
    if (!organizationId) {
      throw new AppError(
        "Organization context is required",
        401,
        "ORGANIZATION_CONTEXT_REQUIRED",
      );
    }

    return this.duesRepository.getDues(organizationId, filters);
  }
}

module.exports = DuesService;
