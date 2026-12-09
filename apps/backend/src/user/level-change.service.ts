import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ChangeLevel, SkillLevel } from '@govolley/shared-types';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class LevelChangeService {
  constructor(private readonly prisma: PrismaService) {}

  change(actorId: number, learnerId: number, action: ChangeLevel) {
    return this.prisma.$transaction(async (tx) => {
      // Serialize with booking eligibility and role changes. Lock in stable
      // order even when two staff members are participants in each other's groups.
      const users = await tx.$queryRaw<
        { id: number; role: string; skillLevel: SkillLevel }[]
      >`SELECT id, role, "skillLevel" FROM "User"
        WHERE id IN (${actorId}, ${learnerId}) ORDER BY id FOR UPDATE`;
      const actor = users.find((user) => user.id === actorId);
      if (!actor || !['COACH', 'ADMIN'].includes(actor.role))
        throw new ForbiddenException('Недостаточно прав');
      const learner = users.find((user) => user.id === learnerId);
      if (!learner) throw new NotFoundException('Ученик не найден');
      const oldLevel = learner.skillLevel;
      if (oldLevel === 'NOT_SET')
        throw new ConflictException('Сначала ученик должен пройти анкету');
      const { requestId, skillLevel, reason } = action;
      const previous = await tx.skillLevelChange.findUnique({
        where: { actorId_requestId: { actorId, requestId } },
      });
      if (previous) {
        if (
          previous.learnerId !== learnerId ||
          previous.newLevel !== skillLevel ||
          previous.reason !== reason
        )
          throw new ConflictException('Идентификатор действия уже использован');
        return oldLevel;
      }
      if (oldLevel === skillLevel)
        throw new ConflictException('Этот уровень уже установлен');
      await tx.user.update({ where: { id: learnerId }, data: { skillLevel } });
      await tx.skillLevelChange.create({
        data: {
          actorId,
          learnerId,
          requestId,
          oldLevel,
          newLevel: skillLevel,
          reason,
        },
      });
      return skillLevel;
    });
  }
}
