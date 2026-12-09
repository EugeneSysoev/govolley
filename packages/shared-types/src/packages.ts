import { z } from 'zod';

export const packagePrices = { 5: 2200, 10: 4000 } as const;
const sessions = z.union([z.literal(5), z.literal(10)]);
const id = z.number().int().positive().max(2147483647);
export const ActivatePackageSchema = z.strictObject({
  sessions, paymentReceived: z.literal(true), requestId: z.uuid(),
});
export type ActivatePackage = z.infer<typeof ActivatePackageSchema>;
export const PackageStudentSchema = z.object({
  id, firstName: z.string().nullable(), lastName: z.string().nullable(), username: z.string().nullable(),
});
export const PackageSchema = z.object({
  id, sessions, remaining: z.number().int().nonnegative(),
  startsOn: z.iso.date().nullable(), endsOn: z.iso.date().nullable(),
});
export const StaffPackageSchema = PackageSchema.extend({
  activation: z.object({
    actorId: id, paidBaht: z.number().int().positive(), reason: z.string(), createdAt: z.iso.datetime(),
  }),
});
export type StudentPackage = z.infer<typeof PackageSchema>;
export type StaffPackage = z.infer<typeof StaffPackageSchema>;
