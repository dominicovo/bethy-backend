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
import { Plan, PlanDocument } from '../src/modules/billing/schemas/plan.schema';

describe('Properties (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let otpModel: Model<OtpCodeDocument>;
  let userModel: Model<UserDocument>;
  let planModel: Model<PlanDocument>;
  let memberAccessToken: string;
  let managerAccessToken: string;

  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  // Registers + verifies a user via the real OTP flow, optionally promoting
  // its role before verification so the issued access token's embedded
  // `role` claim (baked in at verify time — see AuthService.verifyOtp)
  // reflects the promotion. Mirrors the helper in test/workspace.e2e-spec.ts.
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
    planModel = moduleRef.get(getModelToken(Plan.name));

    memberAccessToken = await registerAndVerify('Mia Member', 'mia@bethy.app');
    managerAccessToken = await registerAndVerify(
      'Max Manager',
      'max@bethy.app',
      Role.MANAGER,
    );
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('denies property creation for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .send({
        name: '221B Baker Street',
        address: 'Baker Street',
        city: 'London',
        status: 'Vacant',
        houseType: 'Flat',
        propertyType: 'Residential',
        occupancyType: 'Vacant',
      })
      .expect(403);
  });

  it('allows a Manager to create, read, update, and delete a property', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: '221B Baker Street',
        address: 'Baker Street',
        city: 'London',
        status: 'Vacant',
        houseType: 'Flat',
        propertyType: 'Residential',
        occupancyType: 'Vacant',
        units: [{ label: 'Unit A', rentAmount: 1200, status: 'AVAILABLE' }],
      })
      .expect(201);

    const createBody = createRes.body as { _id: string; units: unknown[] };
    const propertyId = createBody._id;
    expect(createBody.units).toHaveLength(1);

    await request(app.getHttpServer())
      .get(`/properties/${propertyId}`)
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/properties/${propertyId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({ status: 'Occupied' })
      .expect(200)
      .expect((res) => {
        const body = res.body as { status?: string };
        expect(body.status).toBe('Occupied');
      });

    await request(app.getHttpServer())
      .delete(`/properties/${propertyId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .expect(200);
  });

  it('lists properties filtered by search term', async () => {
    await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'Rose Cottage',
        address: 'Rose Lane',
        city: 'Bath',
        status: 'Vacant',
        houseType: 'Bungalow',
        propertyType: 'Residential',
        occupancyType: 'Vacant',
      })
      .expect(201);

    const res = await request(app.getHttpServer())
      .get('/properties?search=Rose')
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);

    expect(
      (res.body as Array<{ name: string }>).some(
        (p) => p.name === 'Rose Cottage',
      ),
    ).toBe(true);
  });

  it('lists tenants linked to a property via GET /properties/:id/tenants, and blocks deletion while linked', async () => {
    const propertyRes = await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'Rose Cottage 2',
        address: 'Rose Lane',
        city: 'Bath',
        status: 'Leasing',
        houseType: 'Bungalow',
        propertyType: 'Residential',
        occupancyType: 'Multi-unit',
        units: [{ label: 'Unit A', rentAmount: 900, status: 'AVAILABLE' }],
      })
      .expect(201);
    const propertyBody = propertyRes.body as {
      _id: string;
      units: Array<{ _id: string }>;
    };
    const linkedPropertyId = propertyBody._id;
    const linkedUnitId = propertyBody.units[0]._id;

    await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'Irene Adler',
        email: 'irene@bethy.app',
        phone: '0711111111',
        propertyId: linkedPropertyId,
        unitId: linkedUnitId,
        status: 'Current',
        rentAmount: 900,
        rentBillingPeriod: 'MONTHLY',
        rentDueDay: 5,
      })
      .expect(201);

    const tenantsRes = await request(app.getHttpServer())
      .get(`/properties/${linkedPropertyId}/tenants`)
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);

    expect(tenantsRes.body).toHaveLength(1);
    expect((tenantsRes.body as Array<{ name: string }>)[0].name).toBe(
      'Irene Adler',
    );

    const deleteRes = await request(app.getHttpServer())
      .delete(`/properties/${linkedPropertyId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .expect(409);

    const deleteBody = deleteRes.body as {
      statusCode: number;
      error: string;
    };
    expect(deleteBody.statusCode).toBe(409);
    expect(deleteBody.error).toBe('Conflict');
  });

  it('rejects property creation that would exceed the plan unit cap with a 409', async () => {
    // No Subscription document is ever created in this test file, so
    // BillingLimitsService.getActivePlan() falls back to the `pro`-keyed
    // Plan (see billing-limits.service.ts). Seeding just that Plan is
    // therefore enough to make the real cap-enforcement path run — no
    // Subscription needed.
    const existing = await request(app.getHttpServer())
      .get('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .expect(200);
    const currentUnitTotal = (
      existing.body as Array<{ units?: unknown[] }>
    ).reduce((sum, p) => sum + (p.units?.length ?? 0), 0);

    await planModel.findOneAndUpdate(
      { key: 'pro' },
      {
        $set: {
          key: 'pro',
          name: 'Pro',
          price: 49,
          period: 'month',
          unitCap: currentUnitTotal,
          teamCap: null,
        },
      },
      { upsert: true },
    );

    const res = await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'Over Cap Cottage',
        address: 'Cap Lane',
        city: 'Bath',
        status: 'Vacant',
        houseType: 'Bungalow',
        propertyType: 'Residential',
        occupancyType: 'Vacant',
        units: [{ label: 'Unit A', rentAmount: 500, status: 'AVAILABLE' }],
      })
      .expect(409);

    expect(res.body).toEqual(
      expect.objectContaining({ statusCode: 409, error: 'Conflict' }),
    );
  });
});
