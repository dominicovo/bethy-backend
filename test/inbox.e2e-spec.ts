import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';

describe('Inbox (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let tokenA: string;
  let tokenB: string;
  let tokenC: string;
  let userBId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
    // No .env file exists in this worktree (by design — .env is gitignored), so
    // JWT secrets aren't otherwise set for the test process. AuthService.issueTokens
    // reads them directly from process.env, so they must be set before AppModule
    // compiles, same precedent as test/meeting.e2e-spec.ts and
    // test/calendar.e2e-spec.ts (the .overrideModule(MongooseModule) approach
    // from the task brief is known-broken in this codebase).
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
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const userA = await usersService.create({
      name: 'Ada',
      email: 'ada@bethy.app',
      isEmailVerified: true,
    });
    const userB = await usersService.create({
      name: 'Bo',
      email: 'bo@bethy.app',
      isEmailVerified: true,
    });
    const userC = await usersService.create({
      name: 'Cy',
      email: 'cy@bethy.app',
      isEmailVerified: true,
    });
    userBId = userB._id.toString();

    tokenA = (
      await authService.issueTokens(
        userA._id.toString(),
        userA.email,
        userA.role,
      )
    ).accessToken;
    tokenB = (
      await authService.issueTokens(
        userB._id.toString(),
        userB.email,
        userB.role,
      )
    ).accessToken;
    tokenC = (
      await authService.issueTokens(
        userC._id.toString(),
        userC.email,
        userC.role,
      )
    ).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  let sentMessageId: string;
  let inboxMessageId: string;

  it('sends a message, creating a sent copy and an inbox copy', async () => {
    const res = await request(app.getHttpServer())
      .post('/messages')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ toUserId: userBId, subject: 'Welcome', body: 'Hi Bo' })
      .expect(201);

    sentMessageId = (res.body as { _id: string })._id;
    expect((res.body as { folder: string }).folder).toBe('sent');

    const inboxRes = await request(app.getHttpServer())
      .get('/messages?folder=inbox')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    const inboxBody = inboxRes.body as { _id: string; read: boolean }[];
    expect(inboxBody).toHaveLength(1);
    expect(inboxBody[0].read).toBe(false);
    inboxMessageId = inboxBody[0]._id;
  });

  it('marks the message read when the recipient opens it', async () => {
    const res = await request(app.getHttpServer())
      .get(`/messages/${inboxMessageId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    expect((res.body as { read: boolean }).read).toBe(true);
  });

  it("stars and archives the recipient's copy independently of the sender's copy", async () => {
    await request(app.getHttpServer())
      .patch(`/messages/${inboxMessageId}/star`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/messages/${inboxMessageId}/archive`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    const sentRes = await request(app.getHttpServer())
      .get(`/messages/${sentMessageId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect((sentRes.body as { folder: string }).folder).toBe('sent');
  });

  it('denies a non-participant from reading the message', async () => {
    await request(app.getHttpServer())
      .get(`/messages/${inboxMessageId}`)
      .set('Authorization', `Bearer ${tokenC}`)
      .expect(403);
  });

  it('rejects an unauthenticated request', async () => {
    await request(app.getHttpServer()).get('/messages').expect(401);
  });
});
