class OrganizationController {
  constructor(organizationService) {
    this.organizationService = organizationService;

    this.getMe = this.getMe.bind(this);
    this.updateMe = this.updateMe.bind(this);
  }

  async getMe(req, res, next) {
    try {
      const organization = await this.organizationService.getOrganization(
        req.user,
      );

      return res.status(200).json({
        success: true,
        message: "Organization retrieved successfully",
        data: { organization },
      });
    } catch (error) {
      next(error);
    }
  }

  async updateMe(req, res, next) {
    try {
      const organization = await this.organizationService.updateOrganization(
        req.validatedBody,
        req.user,
      );

      return res.status(200).json({
        success: true,
        message: "Organization settings updated successfully",
        data: { organization },
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = OrganizationController;