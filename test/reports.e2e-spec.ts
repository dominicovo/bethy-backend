import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';

describe('Reports (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let memberToken: string;
  let ownerToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
    // No .env file exists in this worktree (by design — .env is gitignored), so
    // JWT secrets aren't otherwise set for the test process. AuthService.issueTokens
    // reads them directly from process.env, so they must be set before AppModule
    // compiles, same precedent as test/calendar.e2e-spec.ts and
    // test/project-task.e2e-spec.ts.
    process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
    process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret';
    // GoogleStrategy's underlying passport-oauth2 Strategy throws at
    // construction time if clientID/clientSecret/callbackURL are falsy, and
    // AuthModule instantiates it eagerly as a provider — so these need a
    // value before AppModule compiles too.
    process.env.GOOGLE_CLIENT_ID ??= 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET ??= 'test-google-client-secret';
    process.env.GOOGLE_CALLBACK_URL ??=
      'http://localhost:3001/auth/google/callback';

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);
    const taskModel: Model<any> = moduleRef.get(getModelToken('Task'));
    const invoiceModel: Model<any> = moduleRef.get(getModelToken('Invoice'));

    const member = await usersService.create({
      name: 'Mem',
      email: 'mem@bethy.app',
      isEmailVerified: true,
    });
    const owner = await usersService.create({
      name: 'Own',
      email: 'own@bethy.app',
      isEmailVerified: true,
    });
    await usersService.updateRole(owner._id.toString(), Role.OWNER);

    memberToken = (
      await authService.issueTokens(
        member._id.toString(),
        member.email,
        Role.MEMBER,
      )
    ).accessToken;
    ownerToken = (
      await authService.issueTokens(
        owner._id.toString(),
        owner.email,
        Role.OWNER,
      )
    ).accessToken;

    // Task.projectId is a required ObjectId ref with no FK enforcement at
    // the schema level, so any valid ObjectId (here, member._id) is
    // acceptable filler for these report-aggregation tests.
    await taskModel.create({
      projectId: member._id,
      text: 'Fix boiler',
      done: true,
    });
    await taskModel.create({
      projectId: member._id,
      text: 'Repaint hallway',
      done: false,
    });
    // Invoice.stripeInvoiceId is required + unique, unlike the brief's
    // illustrative snippet, so it must be supplied here for the document to
    // save.
    await invoiceModel.create({
      stripeInvoiceId: 'in_test_1',
      amount: 500,
      date: new Date(),
      status: 'paid',
    });
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('returns the report summary for a range', async () => {
    const res = await request(app.getHttpServer())
      .get('/reports/summary?range=30d')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    const body = res.body as {
      tasksCreated: number;
      tasksCompleted: number;
      revenue: number;
    };
    expect(body.tasksCreated).toBe(2);
    expect(body.tasksCompleted).toBe(1);
    expect(body.revenue).toBe(500);
  });

  it('rejects an invalid range', async () => {
    await request(app.getHttpServer())
      .get('/reports/summary?range=bogus')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(400);
  });

  it('denies export for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/reports/export')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ format: 'csv', sections: ['tasks'] })
      .expect(403);
  });

  it('allows export for an Owner role and streams a CSV buffer', async () => {
    const res = await request(app.getHttpServer())
      .post('/reports/export')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ format: 'csv', sections: ['tasks', 'revenue'] })
      .expect(200);

    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Fix boiler');
  });

  it('allows export for an Owner role and streams an XLSX buffer', async () => {
    const res = await request(app.getHttpServer())
      .post('/reports/export')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ format: 'xlsx', sections: ['revenue'] })
      .expect(200);

    expect(res.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    // xlsx is binary, so supertest doesn't parse res.body into a usable
    // object for it the way it does for text/json — assert on the actual
    // byte count the server reported instead.
    expect(Number(res.headers['content-length'])).toBeGreaterThan(0);
  });
});
