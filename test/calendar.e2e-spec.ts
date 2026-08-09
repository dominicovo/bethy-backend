import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';

describe('CalendarModule (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let memberToken: string;
  let managerToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
    // No .env file exists in this worktree (by design — .env is gitignored), so
    // JWT secrets aren't otherwise set for the test process. AuthService.issueTokens
    // reads them directly from process.env, so they must be set before AppModule
    // compiles, same precedent as test/project-task.e2e-spec.ts.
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

    // This test isn't about the auth flow itself, so it skips the
    // register/OTP/login round trip and seeds verified users directly via
    // UsersService, then mints tokens via AuthService.issueTokens — the same
    // established shortcut used in test/project-task.e2e-spec.ts.
    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const member = await usersService.create({
      name: 'Rosalind Franklin',
      email: 'rosalind@bethy.app',
      isEmailVerified: true,
    });
    memberToken = (
      await authService.issueTokens(
        member._id.toString(),
        member.email,
        member.role,
      )
    ).accessToken;

    const manager = await usersService.create({
      name: 'Ada King',
      email: 'ada.king@bethy.app',
      isEmailVerified: true,
      role: Role.MANAGER,
    });
    managerToken = (
      await authService.issueTokens(
        manager._id.toString(),
        manager.email,
        manager.role,
      )
    ).accessToken;
  });

  afterAll(async () => {
    if (app) await app.close();
    await mongod.stop();
  });

  it('denies POST /calendar-events for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/calendar-events')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        title: 'Flat viewing',
        date: '2026-09-01T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        type: 'Viewing',
        location: '12 Baker Street',
      })
      .expect(403);
  });

  it('runs the full calendar event CRUD happy path for a Manager', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/calendar-events')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        title: 'Flat viewing',
        date: '2026-09-01T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        type: 'Viewing',
        location: '12 Baker Street',
      })
      .expect(201);
    const eventId = (createRes.body as { _id: string })._id;

    await request(app.getHttpServer())
      .get('/calendar-events')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/calendar-events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    const updateRes = await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ location: '14 Baker Street' })
      .expect(200);
    expect((updateRes.body as { location: string }).location).toBe(
      '14 Baker Street',
    );

    await request(app.getHttpServer())
      .delete(`/calendar-events/${eventId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/calendar-events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(404);
  });

  it('filters events by from/to query params', async () => {
    await request(app.getHttpServer())
      .post('/calendar-events')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        title: 'August viewing',
        date: '2026-08-10T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        type: 'Viewing',
        location: 'Flat A',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/calendar-events')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        title: 'October viewing',
        date: '2026-10-10T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        type: 'Viewing',
        location: 'Flat B',
      })
      .expect(201);

    const res = await request(app.getHttpServer())
      .get('/calendar-events')
      .query({
        from: '2026-09-01T00:00:00.000Z',
        to: '2026-09-30T23:59:59.000Z',
      })
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    expect(res.body).toHaveLength(0);

    const augustRes = await request(app.getHttpServer())
      .get('/calendar-events')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.000Z',
      })
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    expect(augustRes.body).toHaveLength(1);
    expect((augustRes.body as Array<{ title: string }>)[0].title).toBe(
      'August viewing',
    );
  });
});
