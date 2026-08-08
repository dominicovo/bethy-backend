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

describe('Tenants (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let otpModel: Model<OtpCodeDocument>;
  let userModel: Model<UserDocument>;
  let memberAccessToken: string;
  let managerAccessToken: string;
  let propertyId: string;
  let unitId: string;

  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  // Registers + verifies a user via the real OTP flow, optionally promoting
  // its role before verification so the issued access token's embedded
  // `role` claim (baked in at verify time — see AuthService.verifyOtp)
  // reflects the promotion. Mirrors the helper in test/properties.e2e-spec.ts.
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
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    otpModel = moduleRef.get(getModelToken(OtpCode.name));
    userModel = moduleRef.get(getModelToken(User.name));

    memberAccessToken = await registerAndVerify('Mia Member', 'mia@bethy.app');
    managerAccessToken = await registerAndVerify(
      'Max Manager',
      'max@bethy.app',
      Role.MANAGER,
    );

    const propertyRes = await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: '221B Baker Street',
        address: 'Baker Street',
        city: 'London',
        status: 'Leasing',
        houseType: 'Flat',
        propertyType: 'Residential',
        occupancyType: 'Multi-unit',
        units: [{ label: 'Unit A', rentAmount: 1200, status: 'AVAILABLE' }],
      })
      .expect(201);

    const propertyBody = propertyRes.body as {
      _id: string;
      units: Array<{ _id: string }>;
    };
    propertyId = propertyBody._id;
    unitId = propertyBody.units[0]._id;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('denies tenant creation for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .send({
        name: 'John Watson',
        email: 'john@bethy.app',
        phone: '0700000000',
        propertyId,
        unitId,
        status: 'Current',
        rentAmount: 1200,
        rentBillingPeriod: 'MONTHLY',
        rentDueDay: 1,
      })
      .expect(403);
  });

  it('rejects creating a tenant against a non-existent unit', async () => {
    await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'John Watson',
        email: 'john@bethy.app',
        phone: '0700000000',
        propertyId,
        unitId: '64b64e6f6e6f6e6f6e6f6e6f',
        status: 'Current',
        rentAmount: 1200,
        rentBillingPeriod: 'MONTHLY',
        rentDueDay: 1,
      })
      .expect(404);
  });

  it('allows a Manager to create, read, update, and delete a tenant', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'John Watson',
        email: 'john@bethy.app',
        phone: '0700000000',
        propertyId,
        unitId,
        status: 'Current',
        rentAmount: 1200,
        rentBillingPeriod: 'MONTHLY',
        rentDueDay: 1,
      })
      .expect(201);

    const createBody = createRes.body as { _id: string };
    const tenantId = createBody._id;

    const getRes = await request(app.getHttpServer())
      .get(`/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);
    const getBody = getRes.body as { propertyId: { name: string } };
    expect(getBody.propertyId.name).toBe('221B Baker Street');

    await request(app.getHttpServer())
      .patch(`/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({ status: 'At risk' })
      .expect(200)
      .expect((res) => {
        const body = res.body as { status?: string };
        expect(body.status).toBe('At risk');
      });

    await request(app.getHttpServer())
      .delete(`/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .expect(200);
  });
});
