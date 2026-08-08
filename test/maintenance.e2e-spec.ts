import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/modules/mail/mail.service';
import { UploadService } from '../src/modules/upload/upload.service';
import { User, UserDocument } from '../src/modules/users/schemas/user.schema';
import {
  Property,
  PropertyDocument,
} from '../src/modules/properties/schemas/property.schema';
import {
  Tenant,
  TenantDocument,
} from '../src/modules/tenants/schemas/tenant.schema';
import {
  MaintenanceCategory,
  MaintenancePriority,
} from '../src/modules/maintenance/schemas/maintenance-request.schema';
import {
  Tradesperson,
  TradespersonDocument,
} from '../src/modules/maintenance/schemas/tradesperson.schema';
import { Role } from '../src/common/enums/role.enum';

describe('Maintenance (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let userModel: Model<UserDocument>;
  let propertyModel: Model<PropertyDocument>;
  let tenantModel: Model<TenantDocument>;
  let accessToken: string;
  let propertyId: string;
  let tenantId: string;
  let requestId: string;
  let tradespersonId: string;

  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  // Cloudinary credentials aren't available in this sandbox, so the real
  // UploadService (which calls out to Cloudinary) is replaced with a mock,
  // per the brief's Step 4 note — mirroring how MailService is overridden
  // for OTP/invite e2e tests elsewhere in this suite.
  const uploadService = {
    uploadFile: jest.fn().mockResolvedValue({
      url: 'https://res.cloudinary.com/test/leak.png',
      publicId: 'bethy/test/leak',
    }),
    deleteFile: jest.fn().mockResolvedValue(undefined),
  };

  // Seeds a registered user straight to a verified, role-bearing state via
  // the injected userModel, then goes through the real /auth/login endpoint
  // to obtain an access token. Same direct-DB-seed + real-login shortcut
  // used in test/team.e2e-spec.ts — chosen over the OTP-flow
  // registerAndVerify helper (test/properties.e2e-spec.ts) because
  // maintenance endpoints are open to any authenticated role (per the
  // brief) and don't need role-at-verify-time nuance; a single seeded
  // Manager-role user covers every scenario here.
  const registerAndLogin = async (
    name: string,
    email: string,
    role?: Role,
  ): Promise<string> => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name, email, password: 'password123' })
      .expect(201);

    await userModel
      .findOneAndUpdate(
        { email },
        { isEmailVerified: true, ...(role ? { role } : {}) },
      )
      .exec();

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'password123' })
      .expect(201);

    const body = loginRes.body as { accessToken?: string };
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
      .overrideProvider(UploadService)
      .useValue(uploadService)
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

    userModel = moduleRef.get(getModelToken(User.name));
    propertyModel = moduleRef.get(getModelToken(Property.name));
    tenantModel = moduleRef.get(getModelToken(Tenant.name));

    accessToken = await registerAndLogin(
      'Manager User',
      'manager@bethy.app',
      Role.MANAGER,
    );

    const property = await propertyModel.create({
      name: '12 Elm Street',
      address: '12 Elm Street',
      city: 'London',
      status: 'Occupied',
      houseType: 'Terraced',
      propertyType: 'Residential',
      occupancyType: 'Family let',
      units: [{ label: 'Unit A', rentAmount: 1200, status: 'OCCUPIED' }],
    });
    propertyId = property._id.toString();
    const unitId = property.units[0]._id;

    const tenant = await tenantModel.create({
      name: 'Jamie Rivers',
      email: 'jamie@example.com',
      phone: '+44 7700 900123',
      propertyId: property._id,
      unitId,
      status: 'Current',
      rentAmount: 1200,
      rentBillingPeriod: 'MONTHLY',
      rentDueDay: 1,
    });
    tenantId = tenant._id.toString();

    const tradespersonModel: Model<TradespersonDocument> = moduleRef.get(
      getModelToken(Tradesperson.name),
    );
    const tradesperson = await tradespersonModel.create({
      name: 'Dave Plumb',
      specialty: 'Pipe repair',
      category: MaintenanceCategory.PLUMBING,
      rating: 4.8,
      phone: '+44 7700 900001',
      platform: 'FixNetwork',
    });
    tradespersonId = tradesperson._id.toString();
  });

  afterAll(async () => {
    if (app) await app.close();
    await mongod.stop();
  });

  it('creates a maintenance request with a valid property/tenant and an initial timeline entry', async () => {
    const res = await request(app.getHttpServer())
      .post('/maintenance')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Leaking kitchen tap',
        description: 'Constant drip under the sink',
        category: MaintenanceCategory.PLUMBING,
        priority: MaintenancePriority.MEDIUM,
        propertyId,
        tenantId,
      })
      .expect(201);

    const body = res.body as {
      _id: string;
      status: string;
      timeline: unknown[];
    };
    expect(body.status).toBe('REPORTED');
    expect(body.timeline).toHaveLength(1);
    requestId = body._id;
  });

  it('rejects creation with a non-existent property', async () => {
    await request(app.getHttpServer())
      .post('/maintenance')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Ghost request',
        description: 'n/a',
        category: MaintenanceCategory.GENERAL,
        priority: MaintenancePriority.LOW,
        propertyId: '64b000000000000000000000',
        tenantId,
      })
      .expect(404);
  });

  it('lists requests filterable by property', async () => {
    const res = await request(app.getHttpServer())
      .get('/maintenance')
      .query({ propertyId })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((res.body as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it('updates report fields only', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/maintenance/${requestId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ description: 'Drip has worsened overnight' })
      .expect(200);
    expect((res.body as { description: string }).description).toBe(
      'Drip has worsened overnight',
    );
  });

  it('uploads a photo (UploadService mocked) and pushes its URL onto photos[]', async () => {
    const res = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/photos`)
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('fake-image-bytes'), 'leak.png')
      .expect(201);

    const body = res.body as { photos: string[] };
    expect(Array.isArray(body.photos)).toBe(true);
    expect(body.photos).toContain('https://res.cloudinary.com/test/leak.png');
    expect(uploadService.uploadFile).toHaveBeenCalledWith(
      expect.any(Buffer),
      'maintenance-photos',
    );
  });

  it('rejects an illegal transition straight from REPORTED to approve', async () => {
    await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/approve`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);
  });

  it('walks the full legal state machine: SCOUTING -> AWAITING_APPROVAL -> IN_PROGRESS -> COMPLETED', async () => {
    const scouting = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/start-scouting`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    expect((scouting.body as { status: string }).status).toBe('SCOUTING');

    const matched = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/match-tradesperson`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        tradespersonId,
        scheduledAt: '2026-08-10T10:00:00.000Z',
        feeEstimate: 120,
      })
      .expect(201);
    expect((matched.body as { status: string }).status).toBe(
      'AWAITING_APPROVAL',
    );

    const declined = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/decline`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    const declinedBody = declined.body as {
      status: string;
      tradespersonId?: string;
    };
    expect(declinedBody.status).toBe('SCOUTING');
    expect(declinedBody.tradespersonId).toBeFalsy();

    await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/match-tradesperson`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        tradespersonId,
        scheduledAt: '2026-08-11T10:00:00.000Z',
        feeEstimate: 130,
      })
      .expect(201);

    const approved = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/approve`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    expect((approved.body as { status: string }).status).toBe('IN_PROGRESS');

    const completed = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/complete`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ verificationNote: 'Tenant confirmed the fix' })
      .expect(201);
    const completedBody = completed.body as {
      status: string;
      timeline: unknown[];
    };
    expect(completedBody.status).toBe('COMPLETED');
    expect(completedBody.timeline.length).toBeGreaterThanOrEqual(5);
  });

  it('rejects any further transition once COMPLETED', async () => {
    await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/start-scouting`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);
  });
});
