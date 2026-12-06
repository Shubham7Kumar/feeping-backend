
class RefreshSessionRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async createSession(client, { userId, expiresAt, tokenHash }) {
    const result = await client.query(
      `WITH new_session AS (
         INSERT INTO refresh_sessions (
           user_id,
           family_id,
           expires_at
         )
         VALUES ($1, gen_random_uuid(), $2)
         RETURNING id
       )
       INSERT INTO refresh_session_tokens (
         session_id,
         token_hash
       )
       SELECT id, $3
       FROM new_session
       RETURNING session_id`,
      [userId, expiresAt, tokenHash],
    );

    return result.rows[0].session_id;
  }

  async findTokenForUpdate(client, tokenHash) {
    const result = await client.query(
      `SELECT
         t.id AS token_id,
         t.session_id,
         t.used_at,
         t.revoked_at AS token_revoked_at,
         s.family_id,
         s.user_id,
         s.expires_at,
         s.revoked_at AS session_revoked_at
       FROM refresh_session_tokens t
       JOIN refresh_sessions s ON s.id = t.session_id
       WHERE t.token_hash = $1
       FOR UPDATE OF t, s`,
      [tokenHash],
    );

    return result.rows[0] || null;
  }

  async markTokenUsed(client, tokenId) {
    await client.query(
      `UPDATE refresh_session_tokens
       SET used_at = NOW()
       WHERE id = $1`,
      [tokenId],
    );
  }

  async createRotatedToken(client, { sessionId, tokenHash }) {
    await client.query(
      `INSERT INTO refresh_session_tokens (
         session_id,
         token_hash
       )
       VALUES ($1, $2)`,
      [sessionId, tokenHash],
    );
  }

  async updateLastUsed(client, sessionId) {
    await client.query(
      `UPDATE refresh_sessions
       SET last_used_at = NOW()
       WHERE id = $1`,
      [sessionId],
    );
  }

  async revokeFamily(client, familyId) {
    await client.query(
      `UPDATE refresh_sessions
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE family_id = $1`,
      [familyId],
    );

    await client.query(
      `UPDATE refresh_session_tokens t
       SET revoked_at = COALESCE(t.revoked_at, NOW())
       FROM refresh_sessions s
       WHERE t.session_id = s.id
         AND s.family_id = $1`,
      [familyId],
    );
  }

  async revokeByTokenHash(client, tokenHash) {
    const result = await client.query(
      `SELECT session_id
       FROM refresh_session_tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );

    if (!result.rows[0]) {
      return false;
    }

    const sessionId = result.rows[0].session_id;

    await client.query(
      `UPDATE refresh_sessions
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE id = $1`,
      [sessionId],
    );

    await client.query(
      `UPDATE refresh_session_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE session_id = $1`,
      [sessionId],
    );

    return true;
  }
}

module.exports = RefreshSessionRepository;
