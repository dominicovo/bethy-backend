import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as express from 'express';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Stripe from 'stripe';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/modules/mail/mail.service';
import { UploadService } from '../src/modules/upload/upload.service';
import { User, UserDocument } from '../src/modules/users/schemas/user.schema';

// This suite exists because none of the other e2e specs boot the app the way
// src/main.ts actually does — they all call `moduleRef.createNestApplication()`
// with no options, which keeps Nest's default (enabled) body parser. Task 3.4
// switched main.ts to `NestFactory.create(AppModule, { bodyParser: false })`
// plus manually-wired express middleware (raw body scoped to
// POST /billing/webhook, JSON/urlencoded for everything else), so this is the
// one place that actually exercises that wiring end-to-end: normal JSON
// routes must keep working, multipart file uploads (multer) must keep
// working, and the webhook route must receive the exact raw bytes needed for
// a real HMAC signature check.
describe('main.ts bootstrap wiring (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let accessToken: string;

  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  // Cloudinary credentials aren't available in this sandbox, same reasoning
  // as test/maintenance.e2e-spec.ts — the real UploadService is replaced so
  // the multipart test only exercises multer's parsing, not a live upload.
  const uploadService = {
    uploadFile: jest.fn().mockResolvedValue({
      url: 'https://res.cloudinary.com/test/wiring-check.png',
      publicId: 'bethy/test/wiring-check',
    }),
    deleteFile: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
    process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
    process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret';
    process.env.GOOGLE_CLIENT_ID ??= 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET ??= 'test-google-client-secret';
    process.env.GOOGLE_CALLBACK_URL ??=
      'http://localhost:3001/auth/google/callback';
    // StripeService lazily constructs the real Stripe SDK client on first
    // use (see stripe.service.ts) — it throws synchronously if the secret
    // key is falsy, so a dummy value is required even though no network
    // call is made for signature verification.
    process.env.STRIPE_SECRET_KEY ??= 'sk_test_dummy';
    process.env.STRIPE_WEBHOOK_SECRET ??= 'whsec_test_dummy';

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue(mailService)
      .overrideProvider(UploadService)
      .useValue(uploadService)
      .compile();

    // Mirrors src/main.ts's bootstrap() exactly: bodyParser disabled at the
    // Nest level, then express.raw() scoped to the webhook path registered
    // before the global express.json()/express.urlencoded().
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.use('/billing/webhook', express.raw({ type: 'application/json' }));
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'Wiring Check',
        email: 'wiring-check@bethy.app',
        password: 'password123',
      })
      .expect(201);

    const userModel: Model<UserDocument> = moduleRef.get(
      getModelToken(User.name),
    );
    await userModel
      .findOneAndUpdate(
        { email: 'wiring-check@bethy.app' },
        { isEmailVerified: true },
      )
      .exec();

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'wiring-check@bethy.app', password: 'password123' })
      .expect(201);
    const body = loginRes.body as { accessToken?: string };
    expect(body.accessToken).toBeDefined();
    accessToken = body.accessToken!;
  });

  afterAll(async () => {
    if (app) await app.close();
    await mongod.stop();
  });

  it('still JSON-parses bodies for ordinary routes', async () => {
    // Already exercised once in beforeAll (register/login), but assert it
    // explicitly here as the "normal routes still work" half of this suite.
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'wiring-check@bethy.app', password: 'password123' })
      .expect(201);
  });

  it('still accepts multipart file uploads via multer', async () => {
    const res = await request(app.getHttpServer())
      .post('/uploads')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('fake-image-bytes'), 'leak.png')
      .expect(201);

    expect(uploadService.uploadFile).toHaveBeenCalled();
    const body = res.body as { url?: string };
    expect(body.url).toBe('https://res.cloudinary.com/test/wiring-check.png');
  });

  it('delivers the exact raw bytes to /billing/webhook so signature verification succeeds', async () => {
    const payload = JSON.stringify({
      id: 'evt_test_1',
      type: 'customer.updated',
      data: { object: {} },
    });
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: process.env.STRIPE_WEBHOOK_SECRET!,
    });

    const res = await request(app.getHttpServer())
      .post('/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', header)
      .send(payload)
      .expect(201);

    expect(res.body).toEqual({ received: true });
  });

  it('rejects a webhook whose signature does not match the raw body', async () => {
    const payload = JSON.stringify({
      id: 'evt_test_2',
      type: 'customer.updated',
      data: { object: {} },
    });

    await request(app.getHttpServer())
      .post('/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1,v1=deadbeef')
      .send(payload)
      .expect((response) => {
        expect(response.status).toBeGreaterThanOrEqual(400);
      });
  });
});
