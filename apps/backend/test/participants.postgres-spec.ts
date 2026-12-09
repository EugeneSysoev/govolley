import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { Server } from 'node:http';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { TrainingModule } from '../src/training/training.module.js';
import { UserModule } from '../src/user/user.module.js';
import { StaffParticipantsModule } from '../src/participants/staff-participants.module.js';
import {
  ParticipantResponseSchema,
  BookingResponseSchema,
} from '@govolley/shared-types';
import { randomUUID } from 'node:crypto';
import { TrainingClock } from '../src/training/training-clock.js';

describe('Staff participants over HTTP with PostgreSQL', () => {
  let app: INestApplication<Server>;
  let db: PrismaService;
  let jwt: JwtService;
  let server: Server;
  const userIds: number[] = [];
  const trainingIds: number[] = [];
  beforeAll(async () => {
    const configured = process.env.TEST_DATABASE_URL;
    const target = configured && new URL(configured);
    if (
      !target ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !target.pathname.endsWith('_test')
    )
      throw new Error('Dedicated local test database required');
    process.env.DATABASE_URL = configured;
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ NEXTAUTH_SECRET: 'participants-test-only-secret' })],
        }),
        PrismaModule,
        AuthModule,
        UserModule,
        TrainingModule,
        StaffParticipantsModule,
      ],
    })
      .overrideProvider(TrainingClock)
      .useValue({ now: () => Date.parse('2026-11-02T03:00:00Z') })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    server = app.getHttpServer();
    db = app.get(PrismaService);
    jwt = app.get(JwtService);
  });
  afterAll(async () => {
    if (db) {
      await db.skillLevelChange.deleteMany({
        where: { learnerId: { in: userIds } },
      });
      await db.training.deleteMany({ where: { id: { in: trainingIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app?.close();
  });
  async function account(role: 'USER' | 'COACH' | 'ADMIN' = 'USER') {
    const u = await db.user.create({
      data: { role, firstName: `Participant ${role}`, skillLevel: 'BEGINNER' },
    });
    userIds.push(u.id);
    return { ...u, token: jwt.sign({ sub: u.id, role: 'ADMIN' }) };
  }
  async function fixture() {
    const learner = await account();
    const t = await db.training.create({
      data: {
        title: 'Other coach group',
        date: new Date('2026-11-01'),
        startTime: '07:00',
        endTime: '09:00',
        targetLevel: 'BEGINNER',
        coachName: 'Another coach',
      },
    });
    trainingIds.push(t.id);
    const booking = await db.booking.create({
      data: {
        userId: learner.id,
        trainingId: t.id,
        kind: 'SINGLE_CASH',
        paymentType: 'CASH',
        cashPrice: 500,
      },
    });
    return { learner, t, booking, path: `/api/training/${t.id}/participants` };
  }
  it('changes the learner level, leaving the paid booking and verification intact', async () => {
    const coach = await account('COACH');
    const { learner, booking, path } = await fixture();
    const paid = await db.booking.update({
      where: { id: booking.id },
      data: { cashReceived: true },
    });
    await request(server)
      .patch(`/api/users/${learner.id}/skill-level`)
      .auth(coach.token, { type: 'bearer' })
      .send({
        requestId: randomUUID(),
        skillLevel: 'ADVANCED',
        reason: 'Проверка техники',
      })
      .expect(200);
    const profile = await request(server)
      .get('/api/users/profile')
      .auth(learner.token, { type: 'bearer' })
      .expect(200);
    expect(profile.body).toMatchObject({
      skillLevel: 'ADVANCED',
      isLevelVerified: false,
    });
    const list = await request(server)
      .get(path)
      .auth(coach.token, { type: 'bearer' })
      .expect(200);
    expect(list.body).toMatchObject([
      { user: { skillLevel: 'ADVANCED' }, paymentStatus: 'PAID' },
    ]);
    expect(await db.booking.findUnique({ where: { id: booking.id } })).toEqual(
      paid,
    );
  });
  function changeLevel(token: string, learnerId: number, body: object) {
    return request(server)
      .patch(`/api/users/${learnerId}/skill-level`)
      .auth(token, { type: 'bearer' })
      .send(body);
  }

  it('serializes duplicate changes and keeps an attributed history across corrections and stale retries', async () => {
    const coach = await account('COACH');
    const admin = await account('ADMIN');
    const learner = await account();
    const first = {
      requestId: randomUUID(),
      skillLevel: 'INTERMEDIATE',
      reason: '  Уверенная подача  ',
    };
    const second = {
      requestId: randomUUID(),
      skillLevel: 'ADVANCED',
      reason: 'Проверка на игре',
    };
    const before = Date.now();
    const assign = () =>
      changeLevel(admin.token, learner.id, first).expect(200);
    await Promise.all([assign(), assign()]);
    await changeLevel(coach.token, learner.id, second).expect(200);
    const replay = await assign();
    expect(replay.body).toEqual({ skillLevel: 'ADVANCED' });
    await changeLevel(admin.token, learner.id, {
      ...first,
      reason: 'Другая причина',
    }).expect(409);
    await changeLevel(admin.token, learner.id, {
      ...first,
      requestId: randomUUID(),
      skillLevel: 'BEGINNER',
    }).expect(200);
    const history = await db.skillLevelChange.findMany({
      where: { learnerId: learner.id },
      orderBy: { id: 'asc' },
    });
    expect(history).toMatchObject([
      {
        actorId: admin.id,
        oldLevel: 'BEGINNER',
        newLevel: 'INTERMEDIATE',
        reason: 'Уверенная подача',
      },
      {
        actorId: coach.id,
        oldLevel: 'INTERMEDIATE',
        newLevel: 'ADVANCED',
        reason: second.reason,
      },
      { actorId: admin.id, oldLevel: 'ADVANCED', newLevel: 'BEGINNER' },
    ]);
    for (const entry of history) {
      expect(entry.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
      expect(entry.createdAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    }
  });

  it('checks current authority, protected fields and mandatory onboarding before changing a level', async () => {
    const coach = await account('COACH');
    const learner = await account();
    const change = {
      requestId: randomUUID(),
      skillLevel: 'ADVANCED',
      reason: 'На тренировке',
    };
    await db.user.update({
      where: { id: learner.id },
      data: { skillLevel: 'NOT_SET' },
    });
    await request(server)
      .patch(`/api/users/${learner.id}/skill-level`)
      .send(change)
      .expect(401);
    await changeLevel(learner.token, learner.id, change).expect(403);
    await request(server)
      .patch('/api/users/profile')
      .auth(learner.token, { type: 'bearer' })
      .send({ skillLevel: 'ADVANCED' })
      .expect(400);
    await changeLevel(coach.token, learner.id, change).expect(409);
    const onboarding = () =>
      request(server)
        .patch('/api/users/complete-onboarding')
        .auth(learner.token, { type: 'bearer' })
        .send({ answers: [1, 1, 1, 1, 1] });
    await onboarding().expect(200);
    for (const invalid of [
      { skillLevel: 'NOT_SET' },
      { reason: '   ' },
      { actorId: learner.id },
      { isLevelVerified: true },
      { requestId: 'invalid' },
    ]) {
      await changeLevel(coach.token, learner.id, {
        ...change,
        ...invalid,
      }).expect(400);
    }
    await changeLevel(coach.token, learner.id, change).expect(200);
    await onboarding().expect(409);
    await db.user.update({ where: { id: coach.id }, data: { role: 'USER' } });
    await changeLevel(coach.token, learner.id, {
      ...change,
      requestId: randomUUID(),
      skillLevel: 'BEGINNER',
    }).expect(403);
    expect(
      await db.user.findUnique({ where: { id: learner.id } }),
    ).toMatchObject({ skillLevel: 'ADVANCED' });
    expect(
      await db.skillLevelChange.count({ where: { learnerId: learner.id } }),
    ).toBe(1);
  });

  it('retains an existing place but checks the current level for a new booking and a rebooking after cancellation', async () => {
    const staff = await account('ADMIN');
    const learner = await account();
    async function group(targetLevel: 'BEGINNER' | 'INTERMEDIATE') {
      const training = await db.training.create({
        data: {
          title: 'Future group',
          date: new Date('2026-11-10'),
          startTime: '07:00',
          endTime: '09:00',
          targetLevel,
        },
      });
      trainingIds.push(training.id);
      return training.id;
    }
    const trainingId = await group('BEGINNER');
    const book = (id: number) =>
      request(server)
        .post('/api/training/book')
        .auth(learner.token, { type: 'bearer' })
        .send({ trainingId: id, requestId: randomUUID() });
    await book(trainingId).expect(201);
    const existing = await db.booking.findFirstOrThrow({
      where: { trainingId, userId: learner.id },
    });
    await changeLevel(staff.token, learner.id, {
      requestId: randomUUID(),
      skillLevel: 'INTERMEDIATE',
      reason: 'Перевод в следующую группу',
    }).expect(200);
    expect(await db.booking.findUnique({ where: { id: existing.id } })).toEqual(
      existing,
    );
    await book(await group('BEGINNER')).expect(409);
    await book(await group('INTERMEDIATE')).expect(201);
    await request(server)
      .post('/api/training/unbook')
      .auth(learner.token, { type: 'bearer' })
      .send({ trainingId, bookingId: existing.id })
      .expect(201);
    await book(trainingId).expect(409);
    expect(await db.booking.findMany({ where: { trainingId } })).toMatchObject([
      { id: existing.id, status: 'CANCELLED' },
    ]);
  });

  it('allows a coach to select a learner on another coach group without exposing accounting credentials', async () => {
    const coach = await account('COACH');
    const { learner, path, booking } = await fixture();
    const response = await request(server)
      .get(path)
      .auth(coach.token, { type: 'bearer' })
      .expect(200);
    expect(response.body).toEqual([
      expect.objectContaining({
        id: booking.id,
        user: {
          id: learner.id,
          firstName: learner.firstName,
          lastName: null,
          username: null,
          skillLevel: 'BEGINNER',
        },
      }),
    ]);
  });
  it('records independent attendance and cash corrections with immutable history and stale retry identities', async () => {
    const coach = await account('COACH');
    const admin = await account('ADMIN');
    const { path, booking, learner } = await fixture();
    const write = (actor: typeof coach, body: object) =>
      request(server)
        .patch(`${path}/${booking.id}`)
        .auth(actor.token, { type: 'bearer' })
        .send(body);
    const attendance = {
      requestId: randomUUID(),
      field: 'ATTENDANCE',
      value: 'NO_SHOW',
      reason: 'Не пришёл на тренировку',
    };
    await write(coach, attendance).expect(200);
    const paid = {
      requestId: randomUUID(),
      field: 'CASH_PAYMENT',
      value: true,
      reason: 'Получено 500 наличными',
    };
    await Promise.all([
      write(admin, paid).expect(200),
      write(admin, paid).expect(200),
    ]);
    const paidOwner = await request(server)
      .get('/api/users/bookings')
      .auth(learner.token, { type: 'bearer' })
      .expect(200);
    expect(
      BookingResponseSchema.array().parse(paidOwner.body)[0],
    ).toMatchObject({
      attendanceStatus: 'NO_SHOW',
      cashReceived: true,
      paymentStatus: 'PAID',
    });
    const correction = {
      requestId: randomUUID(),
      field: 'ATTENDANCE',
      value: 'ATTENDED',
      reason: 'Уточнение: ученик пришёл позже',
    };
    await write(admin, correction).expect(200);
    const undo = {
      requestId: randomUUID(),
      field: 'CASH_PAYMENT',
      value: false,
      reason: 'Ошибка: оплатил другой ученик',
    };
    await write(coach, undo).expect(200);
    await write(coach, attendance).expect(200);
    await write(admin, paid).expect(200);
    const response = await request(server)
      .get(path)
      .auth(coach.token, { type: 'bearer' })
      .expect(200);
    const [participant] = ParticipantResponseSchema.array().parse(
      response.body,
    );
    expect(response.body).toEqual([participant]);
    expect(participant).toMatchObject({
      id: booking.id,
      status: 'CONFIRMED',
      attendanceStatus: 'ATTENDED',
      cashReceived: false,
      paymentStatus: 'UNPAID',
    });
    expect(participant.history).toEqual([
      expect.objectContaining({
        field: 'ATTENDANCE',
        oldValue: 'UNMARKED',
        newValue: 'NO_SHOW',
        reason: attendance.reason,
        actor: {
          id: coach.id,
          firstName: coach.firstName,
          lastName: null,
          username: null,
        },
      }),
      expect.objectContaining({
        field: 'CASH_PAYMENT',
        oldValue: 'UNKNOWN',
        newValue: 'true',
        reason: paid.reason,
        actor: {
          id: admin.id,
          firstName: admin.firstName,
          lastName: null,
          username: null,
        },
      }),
      expect.objectContaining({
        field: 'ATTENDANCE',
        oldValue: 'NO_SHOW',
        newValue: 'ATTENDED',
        reason: correction.reason,
      }),
      expect.objectContaining({
        field: 'CASH_PAYMENT',
        oldValue: 'true',
        newValue: 'false',
        reason: undo.reason,
      }),
    ]);
    expect(
      participant.history.every(
        (entry) => entry.createdAt === '2026-11-02T03:00:00.000Z',
      ),
    ).toBe(true);
    await write(admin, { ...paid, value: false }).expect(409);
    await write(coach, { ...undo, requestId: randomUUID() }).expect(409);
    const own = await request(server)
      .get('/api/users/bookings')
      .auth(learner.token, { type: 'bearer' })
      .expect(200);
    expect(BookingResponseSchema.array().parse(own.body)[0]).toMatchObject({
      attendanceStatus: 'ATTENDED',
      cashReceived: false,
      paymentStatus: 'UNPAID',
    });
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: learner.id } })).balance,
    ).toBe(0);
  });
  it.each(['COACH', 'ADMIN'] as const)(
    'enforces current %s rights, strict fields and scoped identities',
    async (role) => {
      const staff = await account(role);
      const ordinary = await account();
      const { path, booking, learner } = await fixture();
      const other = await fixture();
      const body = {
        requestId: randomUUID(),
        field: 'ATTENDANCE',
        value: 'ATTENDED',
        reason: 'Сверка посещения',
      };
      await request(server).get(path).expect(401);
      await request(server)
        .patch(`${path}/${booking.id}`)
        .send(body)
        .expect(401);
      await request(server)
        .get(path)
        .auth(ordinary.token, { type: 'bearer' })
        .expect(403);
      await request(server)
        .patch(`${path}/${booking.id}`)
        .auth(ordinary.token, { type: 'bearer' })
        .send(body)
        .expect(403);
      for (const invalid of [
        { ...body, actorId: ordinary.id },
        { ...body, reason: '' },
        { ...body, value: 'BAD' },
        { ...body, field: 'CASH_PAYMENT', value: 500 },
        { ...body, status: 'CANCELLED' },
      ]) {
        await request(server)
          .patch(`${path}/${booking.id}`)
          .auth(staff.token, { type: 'bearer' })
          .send(invalid)
          .expect(400);
      }
      await request(server)
        .patch(`${path}/${other.booking.id}`)
        .auth(staff.token, { type: 'bearer' })
        .send(body)
        .expect(404);
      await request(server)
        .patch(`${path}/${booking.id}`)
        .auth(staff.token, { type: 'bearer' })
        .send(body)
        .expect(200);
      await request(server)
        .patch(`${other.path}/${other.booking.id}`)
        .auth(staff.token, { type: 'bearer' })
        .send(body)
        .expect(409);
      await request(server)
        .patch(`${path}/${booking.id}`)
        .auth(staff.token, { type: 'bearer' })
        .send({ ...body, reason: 'Другая причина' })
        .expect(409);
      await db.user.update({ where: { id: staff.id }, data: { role: 'USER' } });
      await request(server)
        .get(path)
        .auth(staff.token, { type: 'bearer' })
        .expect(403);
      await request(server)
        .patch(`${path}/${booking.id}`)
        .auth(staff.token, { type: 'bearer' })
        .send(body)
        .expect(403);
      const own = await request(server)
        .get('/api/users/bookings')
        .auth(learner.token, { type: 'bearer' })
        .expect(200);
      const parsed = BookingResponseSchema.array().parse(own.body);
      expect(own.body).toEqual(parsed);
      expect(parsed[0]).toMatchObject({
        status: 'CONFIRMED',
        attendanceStatus: 'ATTENDED',
        paymentStatus: 'UNPAID',
      });
    },
  );
  it('keeps legacy receipt unknown until explicit staff action and never creates debt for cancelled cash no-show', async () => {
    const staff = await account('COACH');
    const { path, booking, learner } = await fixture();
    const legacy = await db.booking.create({
      data: {
        userId: learner.id,
        trainingId: booking.trainingId,
        status: 'CANCELLED',
        paymentType: 'BALANCE',
        cancellationTiming: 'LATE',
        cancelledAt: new Date('2026-10-31T23:00:00Z'),
      },
    });
    const read = async () =>
      ParticipantResponseSchema.array().parse(
        (
          await request(server)
            .get(path)
            .auth(staff.token, { type: 'bearer' })
            .expect(200)
        ).body,
      );
    expect((await read()).find((item) => item.id === legacy.id)).toMatchObject({
      kind: 'LEGACY',
      cashReceived: null,
      paymentStatus: 'UNRECORDED',
      attendanceStatus: 'UNMARKED',
      history: [],
    });
    for (const [field, value] of [
      ['ATTENDANCE', 'NO_SHOW'],
      ['CASH_PAYMENT', true],
      ['CASH_PAYMENT', false],
    ] as const) {
      await request(server)
        .patch(`${path}/${legacy.id}`)
        .auth(staff.token, { type: 'bearer' })
        .send({
          requestId: randomUUID(),
          field,
          value,
          reason: 'Уточнение прежней записи',
        })
        .expect(200);
    }
    expect((await read()).find((item) => item.id === legacy.id)).toMatchObject({
      status: 'CANCELLED',
      cancellationTiming: 'LATE',
      attendanceStatus: 'NO_SHOW',
      paymentStatus: 'UNPAID',
      cashPrice: null,
    });
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: learner.id } })).balance,
    ).toBe(0);
    expect(
      await db.booking.count({ where: { trainingId: booking.trainingId } }),
    ).toBe(2);
  });
});
