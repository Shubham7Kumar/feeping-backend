class OrganizationRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async findById(organizationId, client = this.pool) {
    const result = await client.query(
      `SELECT id, name, timezone, receipt_prefix, created_at, updated_at
       FROM organizations
       WHERE id = $1
       LIMIT 1`,
      [organizationId],
    );

    return result.rows[0] || null;
  }

  async update(organizationId, data, client) {
    const result = await client.query(
      `UPDATE organizations
       SET name = $1,
           timezone = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, name, timezone, receipt_prefix, created_at, updated_at`,
      [data.name, data.timezone, organizationId],
    );

    return result.rows[0] || null;
  }
}

module.exports = OrganizationRepository;