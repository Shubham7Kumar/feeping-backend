
const AuthService = require("./auth.service");
const bcrypt = require("bcryptjs");
jest.mock("../../config/env", () => ({
  JWT_REFRESH_TOKEN_TTL_DAYS: 30,
}));

jest.mock("../../shared/utils/token", () => ({
  generateAccessToken: jest.fn(() => "mock-access-token"),
  generateRefreshToken: jest.fn(() => "mock-refresh-token"),
  hashRefreshToken: jest.fn((token) => `hash-${token}`),
}));

const {
  generateAccessToken,
  generateRefreshToken,
  hashRefreshToken,
} = require("../../shared/utils/token");

describe("AuthService", () => {
  let authRepository;
  let transactionManager;
  let auditRepository;
  let refreshSessionRepository;
  let service;

  const user = {
    id: "user-123",
    organization_id: "org-123",
    name: "Rahul Sharma",
    email: "rahul@example.com",
    role: "owner",
    is_active: true,
    password_hash: bcrypt.hashSync("StrongPassword123!", 4),
  };

  beforeEach(() => {
    jest.clearAllMocks();

    authRepository = {
      createOrganization: jest.fn().mockResolvedValue({
        id: "org-123",
        name: "ABC Coaching",
        timezone: "Asia/Kolkata",
      }),

      createUser: jest.fn().mockImplementation(async (client, data) => ({
        id: "user-123",
        organization_id: data.organizationId,
        name: data.name,
        email: data.email,
        role: "owner",
        is_active: true,
      })),

      findUserByEmail: jest.fn().mockResolvedValue(user),

      findActiveUserById: jest.fn().mockResolvedValue({
        id: user.id,
        organization_id: user.organization_id,
        name: user.name,
        email: user.email,
        role: user.role,
      }),
    };

    transactionManager = {
      execute: jest.fn(async (callback) => callback({})),
    };

    auditRepository = {
      create: jest.fn(),
    };

    refreshSessionRepository = {
      createSession: jest.fn().mockResolvedValue("session-123"),
      findTokenForUpdate: jest.fn(),
      markTokenUsed: jest.fn(),
      createRotatedToken: jest.fn(),
      updateLastUsed: jest.fn(),
      revokeFamily: jest.fn(),
      revokeByTokenHash: jest.fn(),
    };

    service = new AuthService(
      authRepository,
      transactionManager,
      auditRepository,
      refreshSessionRepository,
    );
  });

  test("creates organization and owner", async () => {
    const result = await service.register({
      organizationName: "ABC Coaching",
      name: "Rahul Sharma",
      email: "RAHUL@example.com",
      password: "StrongPassword123!",
    });

    expect(result.user.email).toBe("rahul@example.com");
    expect(result.user.role).toBe("owner");
    expect(result.organization.id).toBe("org-123");
    expect(result.user.password_hash).toBeUndefined();
    expect(transactionManager.execute).toHaveBeenCalledTimes(1);
  });

  test("login creates a refresh session", async () => {
    const result = await service.login({
      email: "RAHUL@example.com",
      password: "StrongPassword123!",
    });

    expect(authRepository.findUserByEmail).toHaveBeenCalledWith(
      "rahul@example.com",
    );

    expect(refreshSessionRepository.createSession).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        userId: user.id,
        tokenHash: "hash-mock-refresh-token",
        expiresAt: expect.any(Date),
      }),
    );

    expect(result.accessToken).toBe("mock-access-token");
    expect(result.refreshToken).toBe("mock-refresh-token");
    expect(result.user.password_hash).toBeUndefined();
  });

  test("login rejects invalid credentials without creating a session", async () => {
    authRepository.findUserByEmail.mockResolvedValue(null);

    await expect(
      service.login({
        email: "unknown@example.com",
        password: "StrongPassword123!",
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
    });

    expect(refreshSessionRepository.createSession).not.toHaveBeenCalled();
  });

  test("refresh rotates the refresh token", async () => {
    refreshSessionRepository.findTokenForUpdate.mockResolvedValue({
      token_id: "token-123",
      session_id: "session-123",
      user_id: user.id,
      family_id: "family-123",
      expires_at: new Date(Date.now() + 60_000),
      used_at: null,
      token_revoked_at: null,
      session_revoked_at: null,
    });

    const result = await service.refreshSession("old-refresh-token");

    expect(hashRefreshToken).toHaveBeenCalledWith("old-refresh-token");

    expect(refreshSessionRepository.markTokenUsed).toHaveBeenCalledWith(
      {},
      "token-123",
    );

    expect(refreshSessionRepository.createRotatedToken).toHaveBeenCalledWith(
      {},
      {
        sessionId: "session-123",
        tokenHash: "hash-mock-refresh-token",
      },
    );

    expect(refreshSessionRepository.updateLastUsed).toHaveBeenCalledWith(
      {},
      "session-123",
    );

    expect(result).toEqual({
      accessToken: "mock-access-token",
      refreshToken: "mock-refresh-token",
    });
  });

  test("refresh rejects an expired session", async () => {
    refreshSessionRepository.findTokenForUpdate.mockResolvedValue({
      token_id: "token-123",
      session_id: "session-123",
      user_id: user.id,
      family_id: "family-123",
      expires_at: new Date(Date.now() - 60_000),
      used_at: null,
      token_revoked_at: null,
      session_revoked_at: null,
    });

    await expect(
      service.refreshSession("old-refresh-token"),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: "INVALID_REFRESH_TOKEN",
    });

    expect(refreshSessionRepository.markTokenUsed).not.toHaveBeenCalled();
  });

  test("refresh reuse revokes the token family", async () => {
    refreshSessionRepository.findTokenForUpdate.mockResolvedValue({
      token_id: "token-123",
      session_id: "session-123",
      user_id: user.id,
      family_id: "family-123",
      expires_at: new Date(Date.now() + 60_000),
      used_at: new Date(),
      token_revoked_at: null,
      session_revoked_at: null,
    });

    await expect(
      service.refreshSession("previously-used-token"),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: "INVALID_REFRESH_TOKEN",
    });

    expect(refreshSessionRepository.revokeFamily).toHaveBeenCalledWith(
      {},
      "family-123",
    );
  });

  test("logout revokes the current refresh session", async () => {
    refreshSessionRepository.revokeByTokenHash.mockResolvedValue(true);

    await service.logout("mock-refresh-token");

    expect(refreshSessionRepository.revokeByTokenHash).toHaveBeenCalledWith(
      {},
      "hash-mock-refresh-token",
    );

    expect(transactionManager.execute).toHaveBeenCalledTimes(1);
  });
});
