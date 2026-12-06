
const bcrypt = require("bcryptjs");
const AppError = require("../../shared/errors/AppError");
const env = require("../../config/env");

const {
  generateAccessToken,
  generateRefreshToken,
  hashRefreshToken,
} = require("../../shared/utils/token");

class AuthService {
  constructor(
    authRepository,
    transactionManager,
    auditRepository,
    refreshSessionRepository,
  ) {
    this.authRepository = authRepository;
    this.transactionManager = transactionManager;
    this.auditRepository = auditRepository;
    this.refreshSessionRepository = refreshSessionRepository;
  }

  async register(data) {
    const organizationName = data.organizationName.trim();
    const name = data.name.trim();
    const email = data.email.trim().toLowerCase();
    const password = data.password;

    if (Buffer.byteLength(password, "utf8") > 72) {
      throw new AppError(
        "Password cannot exceed 72 bytes",
        400,
        "PASSWORD_TOO_LONG",
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    try {
      return await this.transactionManager.execute(async (client) => {
        const organization = await this.authRepository.createOrganization(
          client,
          organizationName,
        );

        const user = await this.authRepository.createUser(client, {
          organizationId: organization.id,
          name,
          email,
          passwordHash,
        });

        return {
          organization: {
            id: organization.id,
            name: organization.name,
            timezone: organization.timezone,
          },
          user,
        };
      });
    } catch (error) {
      if (error.code === "23505") {
        throw new AppError(
          "An account with this email already exists",
          409,
          "EMAIL_ALREADY_EXISTS",
        );
      }

      throw error;
    }
  }

  async login(data) {
    const email = data.email.trim().toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);

    if (!user || !user.is_active) {
      throw new AppError(
        "Invalid email or password",
        401,
        "INVALID_CREDENTIALS",
      );
    }

    const passwordMatches = await bcrypt.compare(
      data.password,
      user.password_hash,
    );

    if (!passwordMatches) {
      throw new AppError(
        "Invalid email or password",
        401,
        "INVALID_CREDENTIALS",
      );
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken();
    const tokenHash = hashRefreshToken(refreshToken);

    const expiresAt = new Date(
      Date.now() + env.JWT_REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    await this.transactionManager.execute(async (client) => {
      await this.refreshSessionRepository.createSession(client, {
        userId: user.id,
        expiresAt,
        tokenHash,
      });
    });

    const { password_hash, ...safeUser } = user;

    return {
      user: safeUser,
      accessToken,
      refreshToken,
    };
  }

  async refreshSession(rawToken) {
    if (!rawToken || typeof rawToken !== "string") {
      throw new AppError(
        "Refresh session is invalid",
        401,
        "INVALID_REFRESH_TOKEN",
      );
    }

    const tokenHash = hashRefreshToken(rawToken);

    const newRefreshToken = generateRefreshToken();
    const newTokenHash = hashRefreshToken(newRefreshToken);

    const result = await this.transactionManager.execute(async (client) => {
      const storedToken =
        await this.refreshSessionRepository.findTokenForUpdate(
          client,
          tokenHash,
        );

      if (!storedToken) {
        throw new AppError(
          "Refresh session is invalid",
          401,
          "INVALID_REFRESH_TOKEN",
        );
      }

      if (storedToken.used_at) {
        await this.refreshSessionRepository.revokeFamily(
          client,
          storedToken.family_id,
        );

        return { reuseDetected: true };
      }

      if (
        storedToken.token_revoked_at ||
        storedToken.session_revoked_at ||
        new Date(storedToken.expires_at) <= new Date()
      ) {
        throw new AppError(
          "Refresh session has expired or been revoked",
          401,
          "INVALID_REFRESH_TOKEN",
        );
      }

      const user = await this.authRepository.findActiveUserById(
        storedToken.user_id,
      );

      if (!user) {
        await this.refreshSessionRepository.revokeFamily(
          client,
          storedToken.family_id,
        );

        return { unavailable: true };
      }

      await this.refreshSessionRepository.markTokenUsed(
        client,
        storedToken.token_id,
      );

      await this.refreshSessionRepository.createRotatedToken(client, {
        sessionId: storedToken.session_id,
        tokenHash: newTokenHash,
      });

      await this.refreshSessionRepository.updateLastUsed(
        client,
        storedToken.session_id,
      );

      return {
        user,
        accessToken: generateAccessToken(user),
      };
    });

    if (result.reuseDetected || result.unavailable) {
      throw new AppError(
        "Refresh session is no longer valid",
        401,
        "INVALID_REFRESH_TOKEN",
      );
    }

    return {
      accessToken: result.accessToken,
      refreshToken: newRefreshToken,
    };
  }

  async logout(rawToken) {
    if (!rawToken || typeof rawToken !== "string") {
      return;
    }

    const tokenHash = hashRefreshToken(rawToken);

    await this.transactionManager.execute(async (client) => {
      await this.refreshSessionRepository.revokeByTokenHash(
        client,
        tokenHash,
      );
    });
  }

  async getCurrentUser(userId) {
    const user = await this.authRepository.findActiveUserById(userId);

    if (!user) {
      throw new AppError(
        "User account is unavailable",
        401,
        "USER_NOT_AVAILABLE",
      );
    }

    return user;
  }

  async updateProfile(data, user) {
    if (!user?.id || !user?.organizationId) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED",
      );
    }

    return this.transactionManager.execute(async (client) => {
      const updatedUser = await this.authRepository.updateProfile(
        user.id,
        data.name,
        client,
      );

      if (!updatedUser) {
        throw new AppError(
          "User account is unavailable",
          404,
          "USER_NOT_AVAILABLE",
        );
      }

      await this.auditRepository.create(
        {
          organizationId: user.organizationId,
          actorUserId: user.id,
          action: "user.profile_updated",
          entityType: "user",
          entityId: user.id,
          details: {
            changes: {
              name: {
                from: user.name,
                to: updatedUser.name,
              },
            },
          },
        },
        client,
      );

      return updatedUser;
    });
  }
}

module.exports = AuthService;
