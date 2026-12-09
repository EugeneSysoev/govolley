import { z } from 'zod';

export const AssignedLevelSchema = z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']);
export const ChangeLevelSchema = z.strictObject({
  skillLevel: AssignedLevelSchema,
  requestId: z.uuid().transform((id) => id.toLowerCase()),
  reason: z.string().trim().min(1).max(500),
});
export type ChangeLevel = z.infer<typeof ChangeLevelSchema>;
