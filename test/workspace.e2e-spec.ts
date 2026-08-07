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
import { User, UserDocument } from '../src/modules/users/schemas/user.schema';
import { Role } from '../src/common/enums/role.enum';

describe('Workspace (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let otpModel: Model<OtpCodeDocument>;
  let userModel: Model<UserDocument>;
  let memberAccessToken: string;
  let adminAccessToken: string;

  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  // Registers + verifies a user via the real OTP flow, optionally promoting
  // its role before verification so the issued access token's embedded
  // `role` claim (baked in at verify time — see AuthService.verifyOtp)
  // reflects the promotion.
  const registerAndVerify = async (
    name: string,
    email: string,
    role?: Role,
  ): Promise<string> => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name, email, password: 'password123' })
      .expect(201);

    if (role) {
      await userModel.findOneAndUpdate({ email }, { role }).exec();
    }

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

    const body = verifyRes.body as { accessToken?: string };
    expect(body.accessToken).toBeDefined();
    return body.accessToken!;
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
    userModel = moduleRef.get(getModelToken(User.name));

    memberAccessToken = await registerAndVerify(
      'Marge Member',
      'marge@bethy.app',
    );
    adminAccessToken = await registerAndVerify(
      'Aria Admin',
      'aria@bethy.app',
      Role.ADMIN,
    );
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('returns the singleton workspace on first read', async () => {
    const res = await request(app.getHttpServer())
      .get('/workspace')
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);
    const body = res.body as { name?: string };
    expect(body.name).toBe('Bethy AI');
  });

  it('rejects unauthenticated access to the workspace', async () => {
    await request(app.getHttpServer()).get('/workspace').expect(401);
  });

  it('denies PATCH /workspace for a Member role', async () => {
    await request(app.getHttpServer())
      .patch('/workspace')
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .send({ name: 'New Name' })
      .expect(403);
  });

  it('allows PATCH /workspace for an Admin role', async () => {
    const res = await request(app.getHttpServer())
      .patch('/workspace')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ name: 'New Name' })
      .expect(200);
    const body = res.body as { name?: string };
    expect(body.name).toBe('New Name');
  });

  describe('self-service profile', () => {
    it('returns the current user profile via GET /users/me', async () => {
      const res = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${memberAccessToken}`)
        .expect(200);
      const body = res.body as { email?: string };
      expect(body.email).toBe('marge@bethy.app');
    });

    it('rejects unauthenticated access to /users/me', async () => {
      await request(app.getHttpServer()).get('/users/me').expect(401);
    });

    it('updates the current user profile via PATCH /users/me', async () => {
      const res = await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${memberAccessToken}`)
        .send({ name: 'Marge Updated' })
        .expect(200);
      const body = res.body as { name?: string };
      expect(body.name).toBe('Marge Updated');
    });

    it('updates self-service profile fields (phone, city, address, country, username, bio, theme) via PATCH /users/me', async () => {
      const res = await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${memberAccessToken}`)
        .send({
          phone: '+15551234567',
          city: 'Lagos',
          address: '1 Bethy Way',
          country: 'Nigeria',
          username: 'marge_m',
          bio: 'Building things.',
          theme: 'dark',
        })
        .expect(200);
      const body = res.body as {
        phone?: string;
        city?: string;
        address?: string;
        country?: string;
        username?: string;
        bio?: string;
        theme?: string;
      };
      expect(body.phone).toBe('+15551234567');
      expect(body.city).toBe('Lagos');
      expect(body.address).toBe('1 Bethy Way');
      expect(body.country).toBe('Nigeria');
      expect(body.username).toBe('marge_m');
      expect(body.bio).toBe('Building things.');
      expect(body.theme).toBe('dark');
    });

    it('rejects an invalid theme value on PATCH /users/me', async () => {
      await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${memberAccessToken}`)
        .send({ theme: 'neon' })
        .expect(400);
    });
  });
});
