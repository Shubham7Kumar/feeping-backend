require("dotenv").config();

const { randomUUID } = require("crypto");

const createTestPool = require("../../infrastructure/database/createTestPool");
const StudentRepository = require("./student.repository");
const StudentService = require("./student.service");
const TransactionManager = require("../../infrastructure/database/TransactionManager");
describe("StudentService PostgreSQL integration", () => {
  let pool;
  let studentRepository;
  let studentService;

  let organizationId;
  let otherOrganizationId;

  beforeAll(() => {
    pool = createTestPool();

    studentRepository = new StudentRepository(pool);

    const transactionManager = new TransactionManager(pool);

    studentService = new StudentService(studentRepository, transactionManager);
  });

  beforeEach(async () => {
    const organization = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      [`Student Test ${randomUUID()}`],
    );

    organizationId = organization.rows[0].id;

    const otherOrganization = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      [`Other Student Test ${randomUUID()}`],
    );

    otherOrganizationId = otherOrganization.rows[0].id;
  });

  afterEach(async () => {
    if (organizationId) {
      await pool.query(`DELETE FROM students WHERE organization_id = $1`, [
        organizationId,
      ]);

      await pool.query(`DELETE FROM organizations WHERE id = $1`, [
        organizationId,
      ]);

      organizationId = null;
    }

    if (otherOrganizationId) {
      await pool.query(`DELETE FROM students WHERE organization_id = $1`, [
        otherOrganizationId,
      ]);

      await pool.query(`DELETE FROM organizations WHERE id = $1`, [
        otherOrganizationId,
      ]);

      otherOrganizationId = null;
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  async function createStudent(name, admissionNumber, orgId = organizationId) {
    return studentRepository.create({
      organizationId: orgId,
      name: name || `Test Student ${randomUUID()}`,
      admissionNumber: admissionNumber || null,
    });
  }

  async function getOrganizationAdmissionDetails(orgId) {
    const result = await pool.query(
      `SELECT
       receipt_prefix,
       EXTRACT(
         YEAR FROM CURRENT_TIMESTAMP AT TIME ZONE timezone
       )::INTEGER AS admission_year
     FROM organizations
     WHERE id = $1`,
      [orgId],
    );

    return result.rows[0];
  }

  test("returns paginated students with correct metadata", async () => {
    await createStudent("Rahul Sharma", `ADM-${randomUUID()}`);
    await createStudent("Priya Singh", `ADM-${randomUUID()}`);
    await createStudent("Amit Kumar", `ADM-${randomUUID()}`);

    const result = await studentService.getStudents(organizationId, {
      page: 1,
      limit: 2,
    });

    expect(result.students).toHaveLength(2);

    expect(result.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
  });

  test("searches students by name or admission number", async () => {
    await createStudent("Rahul Sharma", "ADM-RAHUL");
    await createStudent("Priya Singh", "ADM-PRIYA");
    await createStudent("Amit Kumar", "ADM-AMIT");

    const nameResult = await studentService.getStudents(organizationId, {
      search: "rahul",
    });

    expect(nameResult.students).toHaveLength(1);
    expect(nameResult.students[0].name).toBe("Rahul Sharma");

    const admissionResult = await studentService.getStudents(organizationId, {
      search: "ADM-PRIYA",
    });

    expect(admissionResult.students).toHaveLength(1);
    expect(admissionResult.students[0].admission_number).toBe("ADM-PRIYA");
  });

  test("filters students by active and inactive status", async () => {
    const activeStudent = await createStudent("Active Student", "ADM-ACTIVE");

    const inactiveStudent = await createStudent(
      "Inactive Student",
      "ADM-INACTIVE",
    );

    await pool.query(
      `UPDATE students
       SET is_active = FALSE
       WHERE id = $1 AND organization_id = $2`,
      [inactiveStudent.id, organizationId],
    );

    const activeResult = await studentService.getStudents(organizationId, {
      status: "active",
    });

    const inactiveResult = await studentService.getStudents(organizationId, {
      status: "inactive",
    });

    expect(activeResult.students.map((student) => student.id)).toContain(
      activeStudent.id,
    );

    expect(activeResult.students).toHaveLength(1);

    expect(inactiveResult.students.map((student) => student.id)).toContain(
      inactiveStudent.id,
    );

    expect(inactiveResult.students).toHaveLength(1);
  });

  test("does not return students belonging to another organization", async () => {
    const otherOrganization = await pool.query(
      `INSERT INTO organizations (name)
       VALUES ($1)
       RETURNING id`,
      [`Other Student Test ${randomUUID()}`],
    );

    otherOrganizationId = otherOrganization.rows[0].id;

    await createStudent("My Organization Student", "ADM-MINE");

    await studentRepository.create({
      organizationId: otherOrganizationId,
      name: "Other Organization Student",
      admissionNumber: "ADM-OTHER",
    });

    const result = await studentService.getStudents(organizationId);

    expect(result.students).toHaveLength(1);
    expect(result.students[0].name).toBe("My Organization Student");
    expect(result.students[0].organization_id).toBe(organizationId);
  });

  test("updates student details successfully", async () => {
    const student = await createStudent("Rahul Sharma", "ADM-OLD");

    const updated = await studentService.updateStudent(
      student.id,
      {
        name: "Rahul Kumar",
        parentName: "Amit Kumar",
        parentWhatsapp: "9876543210",
      },
      organizationId,
    );

    expect(updated.name).toBe("Rahul Kumar");
    expect(updated.admission_number).toBe("ADM-OLD");
    expect(updated.parent_name).toBe("Amit Kumar");
    expect(updated.parent_whatsapp).toBe("9876543210");
  });

  test("rejects updating a student from another organization", async () => {
    const otherOrganization = await pool.query(
      `INSERT INTO organizations (name)
     VALUES ($1)
     RETURNING id`,
      [`Other Organization ${randomUUID()}`],
    );

    otherOrganizationId = otherOrganization.rows[0].id;

    const student = await studentRepository.create({
      organizationId: otherOrganizationId,
      name: "Other Student",
      admissionNumber: "ADM-OTHER",
    });

    await expect(
      studentService.updateStudent(
        student.id,
        { name: "Changed Name" },
        organizationId,
      ),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "STUDENT_NOT_FOUND",
    });
  });

  test("rejects changing an existing admission number", async () => {
    const firstStudent = await createStudent("Rahul", "ADM-101");

    await expect(
      studentService.updateStudent(
        firstStudent.id,
        { admissionNumber: "ADM-102" },
        organizationId,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "ADMISSION_NUMBER_IMMUTABLE",
    });

    const unchangedStudent = await studentRepository.findById(
      firstStudent.id,
      organizationId,
    );

    expect(unchangedStudent.admission_number).toBe("ADM-101");
  });

  test("rejects updating a student that does not exist", async () => {
    await expect(
      studentService.updateStudent(
        randomUUID(),
        { name: "Unknown Student" },
        organizationId,
      ),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "STUDENT_NOT_FOUND",
    });
  });

  test("deactivates an active student", async () => {
    const student = await createStudent("Test Student");

    const updated = await studentService.setStudentActiveStatus(
      student.id,
      false,
      organizationId,
    );

    expect(updated.is_active).toBe(false);
  });

  test("reactivates an inactive student", async () => {
    const student = await createStudent("Test Student");

    await studentService.setStudentActiveStatus(
      student.id,
      false,
      organizationId,
    );

    const updated = await studentService.setStudentActiveStatus(
      student.id,
      true,
      organizationId,
    );

    expect(updated.is_active).toBe(true);
  });

  test("rejects setting the same student status twice", async () => {
    const student = await createStudent("Test Student");

    await expect(
      studentService.setStudentActiveStatus(student.id, true, organizationId),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "STUDENT_STATUS_UNCHANGED",
    });
  });

  test("does not allow another organization to change student status", async () => {
    const student = await createStudent(
      "Other Organization Student",
      "OTHER-101",
      otherOrganizationId,
    );

    await expect(
      studentService.setStudentActiveStatus(student.id, false, organizationId),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "STUDENT_NOT_FOUND",
    });
  });

  test("generates sequential admission numbers automatically", async () => {
    const { receipt_prefix: prefix } =
      await getOrganizationAdmissionDetails(organizationId);

    const firstStudent = await studentService.createStudent(
      { name: "Rahul" },
      organizationId,
    );

    const secondStudent = await studentService.createStudent(
      { name: "Priya" },
      organizationId,
    );

    expect(firstStudent.admission_number).toMatch(
      new RegExp(`^ADM-${prefix}-101-\\d{4}$`),
    );

    expect(secondStudent.admission_number).toBe(
      firstStudent.admission_number.replace("-101-", "-102-"),
    );
  });

  test("keeps admission counters independent across admission years", async () => {
    async function incrementSequence(year) {
      const result = await pool.query(
        `
      INSERT INTO organization_admission_sequences (
        organization_id,
        admission_year,
        last_sequence
      )
      VALUES ($1, $2, 101)
      ON CONFLICT (organization_id, admission_year)
      DO UPDATE SET
        last_sequence =
          organization_admission_sequences.last_sequence + 1,
        updated_at = NOW()
      RETURNING last_sequence
      `,
        [organizationId, year],
      );

      return Number(result.rows[0].last_sequence);
    }

    expect(await incrementSequence(2026)).toBe(101);
    expect(await incrementSequence(2027)).toBe(101);

    // Incrementing 2026 must not affect 2027.
    expect(await incrementSequence(2026)).toBe(102);

    const result = await pool.query(
      `
    SELECT admission_year, last_sequence
    FROM organization_admission_sequences
    WHERE organization_id = $1
    ORDER BY admission_year
    `,
      [organizationId],
    );

    expect(result.rows).toEqual([
      { admission_year: 2026, last_sequence: 102 },
      { admission_year: 2027, last_sequence: 101 },
    ]);
  });

  test("rolls back admission sequence when student creation fails", async () => {
    const { receipt_prefix: prefix, admission_year: year } =
      await getOrganizationAdmissionDetails(organizationId);

    const expectedAdmissionNumber = `ADM-${prefix}-101-${year}`;

    // Simulate a pre-existing admission number that conflicts
    // with the first generated number.
    await createStudent("Existing Student", expectedAdmissionNumber);

    await expect(
      studentService.createStudent({ name: "New Student" }, organizationId),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "ADMISSION_NUMBER_ALREADY_EXISTS",
    });

    // Remove the conflicting fixture.
    await pool.query(
      `DELETE FROM students
     WHERE organization_id = $1
       AND admission_number = $2`,
      [organizationId, expectedAdmissionNumber],
    );

    // The failed transaction must not have consumed 101.
    const student = await studentService.createStudent(
      { name: "New Student" },
      organizationId,
    );

    expect(student.admission_number).toBe(expectedAdmissionNumber);
  });

  test("generates unique admission numbers during concurrent student creation", async () => {
    const studentNames = [
      "Student One",
      "Student Two",
      "Student Three",
      "Student Four",
      "Student Five",
    ];

    const students = await Promise.all(
      studentNames.map((name) =>
        studentService.createStudent({ name }, organizationId),
      ),
    );

    const admissionNumbers = students.map(
      (student) => student.admission_number,
    );

    expect(new Set(admissionNumbers).size).toBe(5);

    const serialNumbers = admissionNumbers
      .map((number) => Number(number.split("-")[2]))
      .sort((a, b) => a - b);

    expect(serialNumbers).toEqual([101, 102, 103, 104, 105]);
  });
});
