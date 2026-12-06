const { z } = require("zod");

const isValidTimezone = (timezone) => {
  try {
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
    });

    return true;
  } catch {
    return false;
  }
};

const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine(isValidTimezone, "Invalid IANA timezone")
      .optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.timezone !== undefined,
    "At least one field is required",
  );

module.exports = {
  updateOrganizationSchema,
};