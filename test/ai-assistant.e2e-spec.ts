import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { AnthropicService } from '../src/modules/ai-assistant/anthropic.service';

describe('AI Assistant (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
    // No .env file exists in this worktree (by design — .env is gitignored), so
    // JWT secrets aren't otherwise set for the test process. AuthService.issueTokens
    // reads them directly from process.env, so they must be set before AppModule
    // compiles, same precedent as test/reports.e2e-spec.ts, test/calendar.e2e-spec.ts
    // and test/project-task.e2e-spec.ts.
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

    // .overrideModule(MongooseModule) is known-broken with the real
    // AppModule (it does not swap the async-registered connection cleanly),
    // so we point Mongoose at the in-memory server via MONGO_URI above
    // instead, and only override AnthropicService so no test ever calls the
    // real Claude API.
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AnthropicService)
      .useValue({
        sendMessage: jest
          .fn()
          .mockResolvedValue('Here is a summary of your portfolio.'),
      })
      .compile();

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
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  let conversationId: string;

  it('creates a conversation, posts a message, and receives a persisted assistant reply', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/ai-assistant/conversations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Portfolio check-in' })
      .expect(201);

    conversationId = (createRes.body as { _id: string })._id;

    const messageRes = await request(app.getHttpServer())
      .post(`/ai-assistant/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ content: 'Which tenants are at risk?' })
      .expect(201);

    const message = messageRes.body as { role: string; content: string };
    expect(message.role).toBe('assistant');
    expect(message.content).toBe('Here is a summary of your portfolio.');

    const historyRes = await request(app.getHttpServer())
      .get(`/ai-assistant/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(historyRes.body).toHaveLength(2);
  });

  it('denies another user from reading this conversation', async () => {
    await request(app.getHttpServer())
      .get(`/ai-assistant/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(403);
  });
});
