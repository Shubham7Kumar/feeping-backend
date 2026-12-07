
const { z } = require("zod");

const duesListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),

    limit: z.coerce.number().int().min(1).max(100).default(20),

    status: z
      .enum(["all", "upcoming", "due_today", "overdue"])
      .default("all"),

    search: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

module.exports = {
  duesListQuerySchema,
};
