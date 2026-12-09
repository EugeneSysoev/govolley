import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { Server } from 'node:http';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { PackagesModule } from '../src/packages/packages.module.js';

import { StaffPackageSchema, PackageSchema } from '@govolley/shared-types';
import { randomUUID } from 'node:crypto';

describe('Package activation over HTTP with PostgreSQL', () => {
  let app: INestApplication<Server>;
  let db: PrismaService;
  let jwt: JwtService;
  let server: Server;
  const userIds: number[] = [];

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
          load: [() => ({ NEXTAUTH_SECRET: 'packages-test-only-secret' })],
        }),
        PrismaModule,
        AuthModule,
        PackagesModule,
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    server = app.getHttpServer();
    db = app.get(PrismaService);
    jwt = app.get(JwtService);
  });
  afterAll(async () => {
    if (db) {
      await db.packageActivation.deleteMany({
        where: { studentId: { in: userIds } },
      });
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

  const route = (id: number) => '/api/packages/students/' + id;
  const purchase = (sessions: number = 5) => ({
    sessions,
    paymentReceived: true,
    requestId: randomUUID(),
  });
  it('activates five paid sessions and records one receipt for the staff member', async () => {
    const staff = await account('COACH');
    const learner = await account();
    const issued = await request(server)
      .post(route(learner.id))
      .auth(staff.token, { type: 'bearer' })
      .send(purchase())
      .expect(201);
    expect(StaffPackageSchema.parse(issued.body)).toMatchObject({
      sessions: 5,
      remaining: 5,
      startsOn: null,
      endsOn: null,
      activation: {
        actorId: staff.id,
        paidBaht: 2200,
        reason: 'Оплата на месте',
      },
    });
    const profile = await request(server)
      .get('/api/packages/me')
      .auth(learner.token, { type: 'bearer' })
      .expect(200);
    expect(profile.body).toEqual([
      {
        id: StaffPackageSchema.parse(issued.body).id,
        sessions: 5,
        remaining: 5,
        startsOn: null,
        endsOn: null,
      },
    ]);
  });

  it('keeps simultaneous retries, stale retries and independent ten-session purchases distinct', async () => {
    const admin = await account('ADMIN');
    const coach = await account('COACH');
    const learner = await account();
    const other = await account();
    await db.user.update({ where: { id: learner.id }, data: { balance: 777 } });
    const post = (body: object, id = learner.id) =>
      request(server)
        .post(route(id))
        .auth(admin.token, { type: 'bearer' })
        .send(body);
    const action = purchase(10);
    const [first, retry] = await Promise.all([
      post(action).expect(201),
      post(action).expect(201),
    ]);
    expect(first.body).toEqual(retry.body);
    const receipt = StaffPackageSchema.parse(first.body);
    expect(receipt).toMatchObject({
      sessions: 10,
      remaining: 10,
      startsOn: null,
      endsOn: null,
      activation: {
        actorId: admin.id,
        paidBaht: 4000,
        reason: 'Оплата на месте',
      },
    });
    const second = StaffPackageSchema.parse(
      (await post(purchase(10)).expect(201)).body,
    );
    expect(second.id).not.toEqual(receipt.id);
    await post(action).expect(201, first.body);
    await post({ ...action, sessions: 5 }).expect(409);
    await post(action, other.id).expect(409);
    await request(server)
      .get(route(learner.id))
      .auth(coach.token, { type: 'bearer' })
      .expect(200, [receipt, second]);
    await request(server)
      .get(route(other.id))
      .auth(admin.token, { type: 'bearer' })
      .expect(200, []);
    await request(server)
      .get('/api/packages/me')
      .auth(learner.token, { type: 'bearer' })
      .expect(200, [PackageSchema.parse(receipt), PackageSchema.parse(second)]);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: learner.id } })).balance,
    ).toBe(777);
  });
  it('rejects forged prices, missing receipts, invalid tariffs, unknown students and direct balance edits', async () => {
    const staff = await account('COACH');
    const learner = await account();
    const post = (body: object, id = learner.id) =>
      request(server)
        .post(route(id))
        .auth(staff.token, { type: 'bearer' })
        .send(body);
    const valid = purchase();
    for (const body of [
      purchase(6),
      purchase(0),
      { ...valid, paidBaht: 1 },
      { ...valid, paymentReceived: false },
      { ...valid, paymentReceived: undefined },
      { ...valid, remaining: 20 },
      { ...valid, actorId: learner.id },
      { ...valid, requestId: 'invalid' },
    ]) {
      await post(body).expect(400);
    }
    await post(valid, 2147483647).expect(404);
    await request(server)
      .patch(route(learner.id))
      .auth(staff.token, { type: 'bearer' })
      .send({ remaining: 100 })
      .expect(404);
    await request(server)
      .get(route(learner.id))
      .auth(staff.token, { type: 'bearer' })
      .expect(200, []);
  });
  it('scopes the directory, receipts and activation to current staff, even with a forged or stale role claim', async () => {
    const learner = await account();
    const coach = await account('COACH');
    const outsider = await account();
    const directory = '/api/packages/students';
    const list = await request(server)
      .get(directory)
      .auth(coach.token, { type: 'bearer' })
      .expect(200);
    expect(list.body).toContainEqual({
      id: learner.id,
      firstName: learner.firstName,
      lastName: null,
      username: null,
    });
    await request(server)
      .post(route(learner.id))
      .auth(coach.token, { type: 'bearer' })
      .send(purchase())
      .expect(201);
    await db.user.update({ where: { id: coach.id }, data: { role: 'USER' } });
    for (const user of [outsider, coach]) {
      for (const path of [directory, route(learner.id)]) {
        await request(server)
          .get(path)
          .auth(user.token, { type: 'bearer' })
          .expect(403);
      }
      for (const id of [learner.id, user.id]) {
        await request(server)
          .post(route(id))
          .auth(user.token, { type: 'bearer' })
          .send(purchase())
          .expect(403);
      }
      await request(server)
        .get('/api/packages/me?studentId=' + learner.id)
        .auth(user.token, { type: 'bearer' })
        .expect(200, []);
    }
    await request(server).get('/api/packages/me').expect(401);
    await request(server).post(route(learner.id)).send(purchase()).expect(401);
  });
});
