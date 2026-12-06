
const jwt = require("jsonwebtoken");
const {
  generateAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashRefreshToken,
} = require("./token");

const SECRET = "test-secret-that-is-at-least-32-characters-long";

jest.mock("../../config/env", () => ({
  JWT_ACCESS_SECRET: "test-secret-that-is-at-least-32-characters-long",
  JWT_ACCESS_EXPIRES_IN: "15m",
}));

describe("Access token utilities", () => {
  const user = {
    id: "user-123",
    organization_id: "org-123",
    role: "owner",
  };

  test("generates and verifies a valid access token", () => {
    const token = generateAccessToken(user);
    const decoded = verifyAccessToken(token);

    expect(decoded.sub).toBe(user.id);
    expect(decoded.organizationId).toBe(user.organization_id);
    expect(decoded.role).toBe(user.role);
    expect(decoded.iss).toBe("feeping-api");
    expect(decoded.aud).toBe("feeping-client");
  });

  test("rejects a token signed with HS384", () => {
    const token = jwt.sign(
      { sub: user.id },
      SECRET,
      {
        algorithm: "HS384",
        issuer: "feeping-api",
        audience: "feeping-client",
      },
    );

    expect(() => verifyAccessToken(token)).toThrow("invalid algorithm");
  });

  test("rejects an expired token", () => {
    const token = jwt.sign(
      { sub: user.id },
      SECRET,
      {
        algorithm: "HS256",
        expiresIn: -1,
        issuer: "feeping-api",
        audience: "feeping-client",
      },
    );

    expect(() => verifyAccessToken(token)).toThrow();
  });

  test("rejects an incorrect issuer", () => {
    const token = jwt.sign(
      { sub: user.id },
      SECRET,
      {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: "another-api",
        audience: "feeping-client",
      },
    );

    expect(() => verifyAccessToken(token)).toThrow();
  });

  test("rejects an incorrect audience", () => {
    const token = jwt.sign(
      { sub: user.id },
      SECRET,
      {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: "feeping-api",
        audience: "another-client",
      },
    );

    expect(() => verifyAccessToken(token)).toThrow();
  });
});

describe("Refresh token utilities", () => {
  test("generates a cryptographically random refresh token", () => {
    const token = generateRefreshToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
  });

  test("hashes refresh tokens consistently using SHA-256", () => {
    const token = generateRefreshToken();

    const firstHash = hashRefreshToken(token);
    const secondHash = hashRefreshToken(token);

    expect(firstHash).toBe(secondHash);
    expect(firstHash).toMatch(/^[a-f0-9]{64}$/);
    expect(firstHash).not.toBe(token);
  });
});
