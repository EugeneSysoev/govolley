import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { packagePrices, type ActivatePackage } from '@govolley/shared-types';
import type { PackageActivation } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

// Activation is the initial credit. Never persist a second editable balance.
function project(entry: PackageActivation, staff: boolean) {
  const { id, sessions, actorId, paidBaht, reason, createdAt } = entry;
  const summary = {
    id,
    sessions,
    remaining: sessions,
    startsOn: null,
    endsOn: null,
  };
  return staff
    ? { ...summary, activation: { actorId, paidBaht, reason, createdAt } }
    : summary;
}

@Injectable()
export class PackagesService {
  constructor(private readonly db: PrismaService) {}

  students() {
    return this.db.user.findMany({
      select: { id: true, firstName: true, lastName: true, username: true },
      orderBy: [{ firstName: 'asc' }, { id: 'asc' }],
    });
  }

  async list(studentId: number, staff: boolean) {
    const entries = await this.db.packageActivation.findMany({
      where: { studentId },
      orderBy: { id: 'asc' },
    });
    return entries.map((entry) => project(entry, staff));
  }

  activate(actorId: number, studentId: number, action: ActivatePackage) {
    return this.db.$transaction(async (tx) => {
      // Training (if any) -> users in id order -> packages. No training lock for issuance.
      const users = await tx.$queryRaw<
        { id: number; role: string }[]
      >`SELECT id, role FROM "User"
        WHERE id IN (${actorId}, ${studentId}) ORDER BY id FOR UPDATE`;
      const actor = users.find((user) => user.id === actorId);
      if (!actor || !['COACH', 'ADMIN'].includes(actor.role))
        throw new ForbiddenException('Недостаточно прав');
      if (!users.some((user) => user.id === studentId))
        throw new NotFoundException('Ученик не найден');
      const { requestId, sessions } = action;
      const previous = await tx.packageActivation.findUnique({
        where: { actorId_requestId: { actorId, requestId } },
      });
      if (previous) {
        if (
          previous.studentId !== studentId ||
          previous.sessions !== sessions
        ) {
          throw new ConflictException('Условия выдачи изменились');
        }
        return project(previous, true);
      }
      const entry = await tx.packageActivation.create({
        data: {
          actorId,
          studentId,
          requestId,
          sessions,
          paidBaht: packagePrices[sessions],
          reason: 'Оплата на месте',
        },
      });
      return project(entry, true);
    });
  }
}
