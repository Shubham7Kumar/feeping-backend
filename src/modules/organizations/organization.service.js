const AppError = require("../../shared/errors/AppError");

class OrganizationService {
  constructor(
    organizationRepository,
    auditRepository,
    transactionManager,
  ) {
    this.organizationRepository = organizationRepository;
    this.auditRepository = auditRepository;
    this.transactionManager = transactionManager;
  }

  async getOrganization(user) {
    if (!user?.organizationId) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED",
      );
    }

    const organization = await this.organizationRepository.findById(
      user.organizationId,
    );

    if (!organization) {
      throw new AppError(
        "Organization not found",
        404,
        "ORGANIZATION_NOT_FOUND",
      );
    }

    return organization;
  }

  async updateOrganization(data, user) {
    if (!user?.id || !user?.organizationId) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED",
      );
    }

    if (user.role !== "owner") {
      throw new AppError(
        "Only the organization owner can update organization settings",
        403,
        "FORBIDDEN",
      );
    }

    return this.transactionManager.execute(async (client) => {
      const existing = await this.organizationRepository.findById(
        user.organizationId,
        client
      );

      if (!existing) {
        throw new AppError(
          "Organization not found",
          404,
          "ORGANIZATION_NOT_FOUND",
        );
      }

      const updatedData = {
        name: data.name ?? existing.name,
        timezone: data.timezone ?? existing.timezone,
      };

      const organization = await this.organizationRepository.update(
        user.organizationId,
        updatedData,
        client,
      );

      if (!organization) {
        throw new AppError(
          "Organization could not be updated",
          404,
          "ORGANIZATION_NOT_FOUND",
        );
      }

      await this.auditRepository.create(
        {
          organizationId: user.organizationId,
          actorUserId: user.id,
          action: "organization.settings_updated",
          entityType: "organization",
          entityId: organization.id,
          details: {
            changes: {
              ...(data.name !== undefined && {
                name: {
                  from: existing.name,
                  to: organization.name,
                },
              }),
              ...(data.timezone !== undefined && {
                timezone: {
                  from: existing.timezone,
                  to: organization.timezone,
                },
              }),
            },
          },
        },
        client,
      );

      return organization;
    });
  }
}

module.exports = OrganizationService;