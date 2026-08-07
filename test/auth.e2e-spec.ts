import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/modules/mail/mail.service';
import {
  OtpCode,
  OtpCodeDocument,
} from '../src/modules/auth/schemas/otp-code.schema';

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let otpModel: Model<OtpCodeDocument>;
  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
    // No .env file exists in this worktree (by design — .env is gitignored), so
    // JWT secrets aren't otherwise set for the test process. AuthService.issueTokens
    // reads them directly from process.env, so they must be set before AppModule
    // compiles, same as MONGO_URI above.
    process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
    process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret';
    // GoogleStrategy's underlying passport-oauth2 Strategy throws at
    // construction time if clientID/clientSecret/callbackURL are falsy, and
    // AuthModule instantiates it eagerly as a provider — so these need a
    // value before AppModule compiles too, same as the JWT secrets above.
    process.env.GOOGLE_CLIENT_ID ??= 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET ??= 'test-google-client-secret';
    process.env.GOOGLE_CALLBACK_URL ??=
      'http://localhost:3001/auth/google/callback';

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue(mailService)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    otpModel = moduleRef.get(getModelToken(OtpCode.name));
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('registers, verifies via OTP, then logs in a user', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'Ada Lovelace',
        email: 'ada@bethy.app',
        password: 'password123',
      })
      .expect(201);

    // Login is gated on email verification until the OTP flow completes.
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'ada@bethy.app', password: 'password123' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/otp/request')
      .send({ email: 'ada@bethy.app', purpose: 'signup' })
      .expect(201);

    expect(mailService.sendOtpEmail).toHaveBeenCalledWith(
      'ada@bethy.app',
      expect.any(String),
    );

    const otpDoc = await otpModel
      .findOne({ email: 'ada@bethy.app', purpose: 'signup' })
      .sort({ createdAt: -1 })
      .exec();
    expect(otpDoc).not.toBeNull();
    const code = otpDoc!.code;

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ email: 'ada@bethy.app', code, purpose: 'signup' })
      .expect(201);

    const verifyBody = verifyRes.body as {
      accessToken?: string;
      refreshToken?: string;
    };
    expect(verifyBody.accessToken).toBeDefined();
    expect(verifyBody.refreshToken).toBeDefined();

    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'ada@bethy.app', password: 'password123' })
      .expect(201);

    const body = res.body as { accessToken?: string; refreshToken?: string };
    expect(body.accessToken).toBeDefined();
    expect(body.refreshToken).toBeDefined();
  });

  it('resets a password via OTP-issued reset token', async () => {
    await request(app.getHttpServer())
      .post('/auth/otp/request')
      .send({ email: 'ada@bethy.app', purpose: 'reset' })
      .expect(201);

    const otpDoc = await otpModel
      .findOne({ email: 'ada@bethy.app', purpose: 'reset' })
      .sort({ createdAt: -1 })
      .exec();
    expect(otpDoc).not.toBeNull();
    const code = otpDoc!.code;

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ email: 'ada@bethy.app', code, purpose: 'reset' })
      .expect(201);

    const verifyBody = verifyRes.body as { resetToken?: string };
    expect(verifyBody.resetToken).toBeDefined();

    await request(app.getHttpServer())
      .post('/auth/reset-password')
      .send({
        resetToken: verifyBody.resetToken,
        newPassword: 'newpassword456',
      })
      .expect(201);

    // Old password no longer works.
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'ada@bethy.app', password: 'password123' })
      .expect(401);

    // New password works.
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'ada@bethy.app', password: 'newpassword456' })
      .expect(201);
  });

  describe('protected routes', () => {
    it('rejects unauthenticated access to a protected route', async () => {
      await request(app.getHttpServer()).get('/auth/sessions').expect(401);
    });

    it('rejects access to a protected route with an invalid token', async () => {
      await request(app.getHttpServer())
        .get('/auth/sessions')
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);
    });

    it('allows access to a protected route with a valid access token', async () => {
      // Use a dedicated, verified user so this test doesn't depend on the
      // order/state of the earlier register/reset-password tests above.
      const email = 'grace@bethy.app';
      const password = 'password123';

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'Grace Hopper', email, password })
        .expect(201);

      await request(app.getHttpServer())
        .post('/auth/otp/request')
        .send({ email, purpose: 'signup' })
        .expect(201);

      const otpDoc = await otpModel
        .findOne({ email, purpose: 'signup' })
        .sort({ createdAt: -1 })
        .exec();
      expect(otpDoc).not.toBeNull();
      const code = otpDoc!.code;

      const verifyRes = await request(app.getHttpServer())
        .post('/auth/otp/verify')
        .send({ email, code, purpose: 'signup' })
        .expect(201);

      const verifyBody = verifyRes.body as { accessToken?: string };
      expect(verifyBody.accessToken).toBeDefined();

      const sessionsRes = await request(app.getHttpServer())
        .get('/auth/sessions')
        .set('Authorization', `Bearer ${verifyBody.accessToken}`)
        .expect(200);

      expect(Array.isArray(sessionsRes.body)).toBe(true);
    });
  });
});
