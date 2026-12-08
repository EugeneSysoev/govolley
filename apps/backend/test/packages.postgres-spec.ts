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
import { PackagesModule } from '../src/packages/packages.module.js';

import { randomUUID } from 'node:crypto';
import { TrainingClock } from '../src/training/training-clock.js';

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
        UserModule,
        TrainingModule,
        PackagesModule,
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
      
      await db.packageActivation.deleteMany({ where: { studentId: { in: userIds } } });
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
    sessions, paymentReceived: true, requestId: randomUUID(),
  });
  it('activates five paid sessions and records one receipt for the staff member', async () => {
    const staff = await account('COACH');
    const learner = await account();
    const issued = await request(server).post(route(learner.id))
      .auth(staff.token, { type: 'bearer' }).send(purchase()).expect(201);
    expect(issued.body).toEqual({
      id: expect.any(Number), sessions: 5, remaining: 5, startsOn: null, endsOn: null,
      activation: { actorId: staff.id, paidBaht: 2200, reason: 'Оплата на месте', createdAt: expect.any(String) }
    });
    const profile = await request(server).get('/api/packages/me').auth(learner.token, { type: 'bearer' }).expect(200);
    expect(profile.body).toEqual([{ id: issued.body.id, sessions: 5, remaining: 5, startsOn: null, endsOn: null }]);
  });
});

