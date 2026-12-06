const { z } = require("zod");

const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(150),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(255),
  password: z.string().min(12).max(72),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(72),
});

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
  })
  .strict();

module.exports = {
  registerSchema,
  loginSchema,
  updateProfileSchema,
};