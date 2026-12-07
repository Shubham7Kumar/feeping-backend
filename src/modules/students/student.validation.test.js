const {
  createStudentSchema,
  updateStudentSchema,
} = require("./student.validation");

describe("Student validation schemas", () => {
  describe("createStudentSchema", () => {
    test("accepts valid student data without admission number", () => {
      const result = createStudentSchema.safeParse({
        name: "Rahul Kumar",
        parentName: "Amit Kumar",
        parentWhatsapp: "9876543210",
      });

      expect(result.success).toBe(true);
    });

    test("rejects client-supplied admission number", () => {
      const result = createStudentSchema.safeParse({
        name: "Rahul Kumar",
        admissionNumber: "ADM-OSC-999-2026",
      });

      expect(result.success).toBe(false);
    });
  });

  describe("updateStudentSchema", () => {
    test("accepts valid student detail updates", () => {
      const result = updateStudentSchema.safeParse({
        name: "Rahul Kumar",
        parentName: "Amit Kumar",
        parentWhatsapp: "9876543210",
      });

      expect(result.success).toBe(true);
    });

    test("rejects admission number modification", () => {
      const result = updateStudentSchema.safeParse({
        admissionNumber: "ADM-OSC-999-2026",
      });

      expect(result.success).toBe(false);
    });

    test("rejects an empty update request", () => {
      const result = updateStudentSchema.safeParse({});

      expect(result.success).toBe(false);
    });
  });
});