class InvoiceRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async create(invoiceData, client = this.pool) {
    const {
      organizationId,
      studentId,
      description,
      amountDue,
      dueDate,
      createdBy,
    } = invoiceData;

    const query = `
        INSERT INTO fee_invoices (
            organization_id,
            student_id,
            description,
            amount_due,
            due_date,
            created_by
        )
        VALUES($1, $2, $3, $4, $5, $6)
        RETURNING
           id,
          organization_id,
          student_id,
          description,
          amount_due,
          due_date::text AS due_date,
          lifecycle_status,
          created_by,
          created_at,
          updated_at
            `;
    const values = [
      organizationId,
      studentId,
      description,
      amountDue,
      dueDate,
      createdBy,
    ];

    const result = await client.query(query, values);
    return result.rows[0];
  }

  async findAll(organizationId, filters = {}) {
    const { page = 1, limit = 20, status, studentId, dueFrom, dueTo } = filters;

    const conditions = ["i.organization_id = $1"];
    const values = [organizationId];

    const addCondition = (sql, value) => {
      values.push(value);
      conditions.push(sql.replace("?", `$${values.length}`));
    };

    if (status) {
      addCondition("i.lifecycle_status = ?", status);
    }

    if (studentId) {
      addCondition("i.student_id = ?", studentId);
    }

    if (dueFrom) {
      addCondition("i.due_date >= ?::date", dueFrom);
    }

    if (dueTo) {
      addCondition("i.due_date <= ?::date", dueTo);
    }

    const whereClause = conditions.join(" AND ");

    // Count query uses the same tenant and filter conditions.
    const countQuery = `
    SELECT COUNT(*)::int AS total
    FROM fee_invoices i
    WHERE ${whereClause}
  `;

    const countResult = await this.pool.query(countQuery, values);
    const total = countResult.rows[0].total;

    const offset = (page - 1) * limit;
    const dataValues = [...values, limit, offset];

    const dataQuery = `
        WITH payment_adjustments_by_payment AS (
          SELECT
            organization_id,
            payment_id,
            SUM(amount_delta) AS total_delta
          FROM payment_adjustments
          WHERE organization_id = $1
          GROUP BY organization_id, payment_id
        ),

        invoice_payment_totals AS (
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
      i.*,
      s.name AS student_name,
      s.admission_number,
      i.due_date::text AS due_date,

      COALESCE(ipt.paid_amount, 0)::numeric(12, 2)::text AS paid_amount,

      GREATEST(
        i.amount_due - COALESCE(ipt.paid_amount, 0),
        0
      )::text AS outstanding_amount

    FROM fee_invoices i

    INNER JOIN students s
      ON s.id = i.student_id
     AND s.organization_id = i.organization_id

    LEFT JOIN invoice_payment_totals ipt
      ON ipt.invoice_id = i.id
     AND ipt.organization_id = i.organization_id

    WHERE ${whereClause}

    ORDER BY i.created_at DESC, i.id DESC

    LIMIT $${values.length + 1}
    OFFSET $${values.length + 2}
  `;

    const dataResult = await this.pool.query(dataQuery, dataValues);

    return {
      invoices: dataResult.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findById(id, organizationId, client = this.pool) {
    const query = `
    SELECT
      i.*,
      i.due_date::text AS due_date,
      s.name AS student_name,
      s.admission_number,

      COALESCE(
        payment_summary.paid_amount,
        0::numeric
      )::text AS paid_amount,

      GREATEST(
        i.amount_due - COALESCE(
          payment_summary.paid_amount,
          0::numeric
        ),
        0::numeric
      )::text AS outstanding_amount,

      COALESCE(
        payment_summary.payments,
        '[]'::json
      ) AS payments

    FROM fee_invoices i

    INNER JOIN students s
      ON s.id = i.student_id
     AND s.organization_id = i.organization_id

    LEFT JOIN LATERAL (
      SELECT
        SUM(
          p.amount + COALESCE(pa.total_delta, 0)
        ) AS paid_amount,

        COALESCE(
          json_agg(
            json_build_object(
              'id', p.id,
              'receipt_number', p.receipt_number,
              'amount', p.amount::text,
              'payment_method', p.payment_method,
              'received_at', p.received_at
            )
            ORDER BY p.received_at DESC, p.created_at DESC
          ),
          '[]'::json
        ) AS payments

      FROM payments p

      LEFT JOIN LATERAL (
        SELECT SUM(pa.amount_delta) AS total_delta
        FROM payment_adjustments pa
        WHERE pa.payment_id = p.id
          AND pa.organization_id = p.organization_id
      ) pa ON TRUE

      WHERE p.organization_id = i.organization_id
        AND p.invoice_id = i.id

    ) payment_summary ON TRUE

    WHERE i.id = $1
      AND i.organization_id = $2

    LIMIT 1
  `;

    const result = await client.query(query, [id, organizationId]);

    return result.rows[0] || null;
  }

  // Locks the invoice until the transaction finishes.
  async findByIdForUpdate(id, organizationId, client) {
    const query = `
      SELECT *
      FROM fee_invoices
      WHERE id = $1 AND organization_id = $2
      FOR UPDATE
    `;

    const result = await client.query(query, [id, organizationId]);
    return result.rows[0] || null;
  }

  // Checks whether any original payment record exists.
  async hasPaymentHistory(invoiceId, organizationId, client) {
    const query = `
      SELECT EXISTS (
        SELECT 1
        FROM payments
        WHERE invoice_id = $1
          AND organization_id = $2
      ) AS has_payments
    `;

    const result = await client.query(query, [invoiceId, organizationId]);

    return result.rows[0].has_payments;
  }

  async update(id, organizationId, fields, client) {
    const updates = [];
    const values = [];
    let position = 1;

    if (fields.description !== undefined) {
      updates.push(`description = $${position++}`);
      values.push(fields.description);
    }

    if (fields.amountDue !== undefined) {
      updates.push(`amount_due = $${position++}`);
      values.push(fields.amountDue);
    }

    if (fields.dueDate !== undefined) {
      updates.push(`due_date = $${position++}`);
      values.push(fields.dueDate);
    }

    updates.push("updated_at = NOW()");

    values.push(id, organizationId);

    const query = `
      UPDATE fee_invoices
      SET ${updates.join(", ")}
      WHERE id = $${position++}
        AND organization_id = $${position}
      RETURNING
      id,
      organization_id,
      student_id,
      description,
      amount_due,
      due_date::text AS due_date,
      lifecycle_status,
      created_by,
      created_at,
      updated_at
      `;

    const result = await client.query(query, values);
    return result.rows[0] || null;
  }

  async cancel(id, organizationId, client) {
    const query = `
      UPDATE fee_invoices
      SET lifecycle_status = 'cancelled',
          updated_at = NOW()
      WHERE id = $1
        AND organization_id = $2
      RETURNING
        id,
        organization_id,
        student_id,
        description,
        amount_due,
        due_date::text AS due_date,
        lifecycle_status,
        created_by,
        created_at,
        updated_at
    `;

    const result = await client.query(query, [id, organizationId]);
    return result.rows[0] || null;
  }
}

module.exports = InvoiceRepository;
