class DuesRepository {
  constructor(pool) {
    this.pool = pool;
  }

  // Shared financial calculation.
  // An adjustment belongs to a payment, so aggregate adjustments per
  // payment first to avoid multiplying payment amounts during joins.
  getDuesCte() {
    return `
      WITH organization_context AS (
        SELECT
          id,
          timezone,
          (NOW() AT TIME ZONE timezone)::date AS local_today
        FROM organizations
        WHERE id = $1
      ),

      payment_adjustments_by_payment AS (
        SELECT
          organization_id,
          payment_id,
          SUM(amount_delta) AS adjustment_delta
        FROM payment_adjustments
        WHERE organization_id = $1
        GROUP BY organization_id, payment_id
      ),

      invoice_paid_totals AS (
        SELECT
          p.organization_id,
          p.invoice_id,
          SUM(
            p.amount + COALESCE(pa.adjustment_delta, 0)
          ) AS effective_paid
        FROM payments p
        LEFT JOIN payment_adjustments_by_payment pa
          ON pa.payment_id = p.id
         AND pa.organization_id = p.organization_id
        WHERE p.organization_id = $1
        GROUP BY p.organization_id, p.invoice_id
      ),

      dues AS (
        SELECT
          i.id AS invoice_id,
          i.organization_id,
          i.student_id,
          i.description,
          i.amount_due,
          i.due_date::text AS due_date,
          i.created_at AS invoice_created_at,

          s.name AS student_name,
          s.admission_number,
          s.parent_name,
          s.parent_whatsapp,
          s.is_active AS student_is_active,

          COALESCE(ipt.effective_paid, 0)::numeric(12, 2)
            AS paid_amount,

          (
            i.amount_due - COALESCE(ipt.effective_paid, 0)
          )::numeric(12, 2) AS outstanding_amount,

          oc.local_today,

          CASE
            WHEN i.due_date > oc.local_today THEN 'upcoming'
            WHEN i.due_date = oc.local_today THEN 'due_today'
            ELSE 'overdue'
          END AS due_status

        FROM fee_invoices i

        INNER JOIN students s
          ON s.id = i.student_id
         AND s.organization_id = i.organization_id

        INNER JOIN organization_context oc
          ON oc.id = i.organization_id

        LEFT JOIN invoice_paid_totals ipt
          ON ipt.invoice_id = i.id
         AND ipt.organization_id = i.organization_id

        WHERE i.organization_id = $1
          AND i.lifecycle_status = 'active'
          AND (
            i.amount_due - COALESCE(ipt.effective_paid, 0)
          ) > 0
      )
    `;
  }

  async getSummary(organizationId) {
    const query = `
      ${this.getDuesCte()}

      SELECT
        COUNT(*)::int AS total_count,

        COUNT(*) FILTER (
          WHERE due_status = 'upcoming'
        )::int AS upcoming_count,

        COUNT(*) FILTER (
          WHERE due_status = 'due_today'
        )::int AS due_today_count,

        COUNT(*) FILTER (
          WHERE due_status = 'overdue'
        )::int AS overdue_count,

        COALESCE(SUM(outstanding_amount), 0)::numeric::text
        AS total_outstanding,

        COALESCE(
        SUM(outstanding_amount)
            FILTER (WHERE due_status = 'upcoming'),
        0
        )::numeric::text AS upcoming_amount,

        COALESCE(
        SUM(outstanding_amount)
            FILTER (WHERE due_status = 'due_today'),
        0
        )::numeric::text AS due_today_amount,

        COALESCE(
        SUM(outstanding_amount)
            FILTER (WHERE due_status = 'overdue'),
        0
        )::numeric::text AS overdue_amount
      FROM dues
    `;

    const result = await this.pool.query(query, [organizationId]);

    return result.rows[0];
  }

  async findAll(organizationId, filters = {}) {
    const { page = 1, limit = 20, status, search } = filters;

    const values = [organizationId];
    const conditions = [];

    const addCondition = (sql, value) => {
      values.push(value);
      conditions.push(sql.replace("?", `$${values.length}`));
    };

    if (status && status !== "all") {
      addCondition("due_status = ?", status);
    }

    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, "\\$&");

      values.push(`%${escapedSearch}%`);
      const parameter = `$${values.length}`;

      conditions.push(`
        (
          student_name ILIKE ${parameter} ESCAPE '\\'
          OR admission_number ILIKE ${parameter} ESCAPE '\\'
          OR description ILIKE ${parameter} ESCAPE '\\'
        )
      `);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const countQuery = `
      ${this.getDuesCte()}

      SELECT COUNT(*)::int AS total
      FROM dues
      ${whereClause}
    `;

    const countResult = await this.pool.query(countQuery, values);
    const total = countResult.rows[0].total;

    const offset = (page - 1) * limit;
    const dataValues = [...values, limit, offset];

    const dataQuery = `
      ${this.getDuesCte()}

      SELECT
        invoice_id,
        student_id,
        student_name,
        admission_number,
        parent_name,
        parent_whatsapp,
        student_is_active,

        description,
        amount_due::numeric(12, 2)::text AS amount_due,
        paid_amount::text AS paid_amount,
        outstanding_amount::text AS outstanding_amount,

        due_date,
        due_status,
        invoice_created_at

      FROM dues

      ${whereClause}

      ORDER BY
        CASE due_status
          WHEN 'overdue' THEN 1
          WHEN 'due_today' THEN 2
          WHEN 'upcoming' THEN 3
        END,
        due_date ASC,
        student_name ASC,
        invoice_id ASC

      LIMIT $${values.length + 1}
      OFFSET $${values.length + 2}
    `;

    const dataResult = await this.pool.query(dataQuery, dataValues);

    return {
      dues: dataResult.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getDues(organizationId, filters = {}) {
    const [summary, result] = await Promise.all([
      this.getSummary(organizationId),
      this.findAll(organizationId, filters),
    ]);

    return {
      summary,
      ...result,
    };
  }
}

module.exports = DuesRepository;
