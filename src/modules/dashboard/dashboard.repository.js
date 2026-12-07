class DashboardRepository {
  constructor(pool) {
    this.pool = pool;
  }

  // All-time student and financial summary.
  // Recorded payments determine actual collections.
  // Payment adjustments determine effective paid balances and outstanding fees.
  async getFinancialSummary(organizationId) {
    const query = `
        WITH payment_adjustments_by_payment AS (
          SELECT
            organization_id,
            payment_id,
            SUM(amount_delta) AS total_delta
          FROM payment_adjustments
          WHERE organization_id = $1
          GROUP BY organization_id, payment_id
        ),

        invoice_paid_totals AS (
          SELECT
            p.organization_id,
            p.invoice_id,
            SUM(
              p.amount + COALESCE(ap.total_delta, 0)
            ) AS paid_amount
          FROM payments p
          LEFT JOIN payment_adjustments_by_payment ap
            ON ap.payment_id = p.id
          AND ap.organization_id = p.organization_id
          WHERE p.organization_id = $1
          GROUP BY p.organization_id, p.invoice_id
        )

      SELECT
        (
          SELECT COUNT(*)::int
          FROM students
          WHERE organization_id = $1
        ) AS total_students,

        (
          SELECT COUNT(*)::int
          FROM students
          WHERE organization_id = $1
            AND is_active = TRUE
        ) AS active_students,

        COALESCE(
          (
            SELECT SUM(amount)
            FROM payments
            WHERE organization_id = $1
          ),
          0
        )::text AS fees_collected,

        COALESCE(
          (
            SELECT SUM(
              GREATEST(
                fi.amount_due - COALESCE(ipt.paid_amount, 0),
                0
              )
            )
            FROM fee_invoices fi
            LEFT JOIN invoice_paid_totals ipt
              ON ipt.invoice_id = fi.id
             AND ipt.organization_id = fi.organization_id
            WHERE fi.organization_id = $1
              AND fi.lifecycle_status = 'active'
          ),
          0
        )::text AS pending_fees
    `;

    const result = await this.pool.query(query, [organizationId]);

    return result.rows[0];
  }

  // Returns all 12 months of the organization's current financial year.
  async getCollectionOverview(organizationId) {
    const query = `
      WITH organization_settings AS (
        SELECT
          id,
          timezone,
          (NOW() AT TIME ZONE timezone)::date AS local_today
        FROM organizations
        WHERE id = $1
      ),

      financial_year AS (
        SELECT
          id,
          timezone,
          make_date(
            EXTRACT(YEAR FROM local_today)::int
              - CASE
                  WHEN EXTRACT(MONTH FROM local_today) < 4 THEN 1
                  ELSE 0
                END,
            4,
            1
          ) AS start_date
        FROM organization_settings
      ),

      months AS (
        SELECT
          fy.id AS organization_id,
          generate_series(
            fy.start_date::timestamp,
            (fy.start_date + INTERVAL '11 months')::timestamp,
            INTERVAL '1 month'
          ) AS month_start
        FROM financial_year fy
      ),

      monthly_totals AS (
        SELECT
          DATE_TRUNC(
            'month',
            p.received_at AT TIME ZONE fy.timezone
          ) AS month_start,

          SUM(p.amount) AS collected

        FROM financial_year fy

        INNER JOIN payments p
          ON p.organization_id = fy.id

        WHERE (p.received_at AT TIME ZONE fy.timezone)
                >= fy.start_date::timestamp

          AND (p.received_at AT TIME ZONE fy.timezone)
                < (fy.start_date + INTERVAL '1 year')::timestamp

        GROUP BY 1
      )

      SELECT
        TO_CHAR(m.month_start, 'YYYY-MM') AS month,
        TO_CHAR(m.month_start, 'Mon') AS label,
        COALESCE(mt.collected, 0)::text AS collected

      FROM months m

      LEFT JOIN monthly_totals mt
        ON mt.month_start = m.month_start

      ORDER BY m.month_start ASC
    `;

    const result = await this.pool.query(query, [organizationId]);

    return result.rows;
  }

  // Latest five payments, using their originally recorded amounts.
  async getRecentPayments(organizationId) {
    const query = `
      SELECT
        p.id,
        p.receipt_number,
        p.amount::text AS amount,
        p.payment_method,
        p.received_at,
        s.id AS student_id,
        s.name AS student_name,
        fi.id AS invoice_id,
        fi.description AS invoice_description
      FROM payments p
      INNER JOIN fee_invoices fi
        ON fi.id = p.invoice_id
       AND fi.organization_id = p.organization_id
      INNER JOIN students s
        ON s.id = fi.student_id
       AND s.organization_id = fi.organization_id
      WHERE p.organization_id = $1
      ORDER BY p.received_at DESC, p.id DESC
      LIMIT 5
    `;

    const result = await this.pool.query(query, [organizationId]);

    return result.rows;
  }

  async getSummary(organizationId) {
    const [financialSummary, collectionOverview, recentPayments] =
      await Promise.all([
        this.getFinancialSummary(organizationId),
        this.getCollectionOverview(organizationId),
        this.getRecentPayments(organizationId),
      ]);

    return {
      students: {
        total: financialSummary.total_students,
        active: financialSummary.active_students,
      },
      fees: {
        collected: financialSummary.fees_collected,
        pending: financialSummary.pending_fees,
      },
      collectionOverview,
      recentPayments,
    };
  }
}

module.exports = DashboardRepository;
