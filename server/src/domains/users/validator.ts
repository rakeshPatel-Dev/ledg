import { z } from "zod";

import { BadRequestError } from "../../common/errors/index.js";

const USERNAME_SCHEMA = z
  .string()
  .min(3, "Username must be at least 3 characters")
  .max(30, "Username must be at most 30 characters")
  .regex(/^[a-z0-9_]+$/, "Only lowercase letters, numbers, and underscores are allowed");

const usernameUpdateSchema = z.object({
  username: USERNAME_SCHEMA,
});

export function validateUsernameUpdate(input: unknown): { username: string } {
  const result = usernameUpdateSchema.safeParse(input);
  if (!result.success) {
    throw new BadRequestError(result.error.issues[0]?.message ?? "Invalid username");
  }
  return result.data;
}

const profileUpdateSchema = z.object({
  name: z.string().min(1, "Name cannot be empty").max(100, "Name is too long").optional(),
  username: USERNAME_SCHEMA.optional(),
  monthStartDay: z
    .number()
    .int()
    .min(1, "Start day must be between 1 and 31")
    .max(31, "Start day must be between 1 and 31")
    .optional(),
});

export function validateProfileUpdate(input: unknown): {
  name?: string;
  username?: string;
  monthStartDay?: number;
} {
  const result = profileUpdateSchema.safeParse(input);
  if (!result.success) {
    throw new BadRequestError(result.error.issues[0]?.message ?? "Invalid profile data");
  }
  return result.data;
}
