import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';

describe('MeetingModule (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let hostToken: string;
  let nonHostToken: string;
  let adminToken: string;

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
    // register/OTP/login round trip and seeds a verified user directly via
    // UsersService, then mints a token via AuthService.issueTokens — the same
    // established shortcut used in test/project-task.e2e-spec.ts and
    // test/calendar.e2e-spec.ts.
    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const host = await usersService.create({
      name: 'Katherine Johnson',
      email: 'katherine@bethy.app',
      isEmailVerified: true,
    });
    hostToken = (
      await authService.issueTokens(host._id.toString(), host.email, host.role)
    ).accessToken;

    const nonHost = await usersService.create({
      name: 'Non Host',
      email: 'nonhost@bethy.app',
      isEmailVerified: true,
    });
    nonHostToken = (
      await authService.issueTokens(
        nonHost._id.toString(),
        nonHost.email,
        nonHost.role,
      )
    ).accessToken;

    const admin = await usersService.create({
      name: 'Admin User',
      email: 'admin@bethy.app',
      isEmailVerified: true,
      role: Role.ADMIN,
    });
    adminToken = (
      await authService.issueTokens(
        admin._id.toString(),
        admin.email,
        admin.role,
      )
    ).accessToken;
  });

  afterAll(async () => {
    if (app) await app.close();
    await mongod.stop();
  });

  it('creates a meeting defaulting hostId and status to the caller/upcoming, then lists and filters it', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Sprint planning',
        date: '2026-09-01T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        location: 'Zoom',
        type: 'Sprint',
      })
      .expect(201);
    expect((createRes.body as { status: string }).status).toBe('upcoming');
    expect((createRes.body as { hostId: string }).hostId).toBeDefined();

    const listRes = await request(app.getHttpServer())
      .get('/meetings')
      .query({ status: 'upcoming', search: 'sprint' })
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    expect(listRes.body).toHaveLength(1);

    await request(app.getHttpServer())
      .get(`/meetings/${(createRes.body as { _id: string })._id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
  });

  it('rejects a create request that tries to smuggle in a hostId or status field', async () => {
    await request(app.getHttpServer())
      .post('/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Client-controlled meeting',
        date: '2026-09-02T10:00:00.000Z',
        startTime: '11:00',
        endTime: '11:30',
        location: 'Zoom',
        type: 'Design',
        hostId: '000000000000000000000000',
        status: 'live',
      })
      .expect(400);
  });

  it('returns 404 for a well-formed but missing meeting id', async () => {
    await request(app.getHttpServer())
      .get('/meetings/000000000000000000000000')
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(404);
  });

  it('allows the host to update their own meeting', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Design review',
        date: '2026-09-02T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        location: 'Zoom',
        type: 'Design',
      })
      .expect(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/meetings/${(createRes.body as { _id: string })._id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ status: 'live' })
      .expect(200);
    expect((updateRes.body as { status: string }).status).toBe('live');
  });

  it("rejects a non-host, non-admin user from updating or deleting someone else's meeting", async () => {
    const createRes = await request(app.getHttpServer())
      .post('/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Client sync',
        date: '2026-09-03T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        location: 'Zoom',
        type: 'Client',
      })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/meetings/${(createRes.body as { _id: string })._id}`)
      .set('Authorization', `Bearer ${nonHostToken}`)
      .send({ status: 'live' })
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/meetings/${(createRes.body as { _id: string })._id}`)
      .set('Authorization', `Bearer ${nonHostToken}`)
      .expect(403);
  });

  it('allows an Admin to delete a meeting they do not host', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Strategy offsite',
        date: '2026-09-04T10:00:00.000Z',
        startTime: '10:00',
        endTime: '10:30',
        location: 'HQ',
        type: 'Strategy',
      })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/meetings/${(createRes.body as { _id: string })._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
