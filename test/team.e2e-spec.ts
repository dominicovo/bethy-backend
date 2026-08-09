import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/modules/mail/mail.service';
import { User, UserDocument } from '../src/modules/users/schemas/user.schema';
import {
  TeamMember,
  TeamMemberDocument,
  Department,
  TeamMemberStatus,
} from '../src/modules/team/schemas/team-member.schema';
import { Role } from '../src/common/enums/role.enum';
import { Plan, PlanDocument } from '../src/modules/billing/schemas/plan.schema';

describe('Team (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let userModel: Model<UserDocument>;
  let teamMemberModel: Model<TeamMemberDocument>;
  let planModel: Model<PlanDocument>;
  let adminToken: string;
  let memberToken: string;
  let teamMemberId: string;

  const mailService = {
    sendOtpEmail: jest.fn().mockResolvedValue(undefined),
    sendInviteEmail: jest.fn().mockResolvedValue(undefined),
  };

  // Seeds a registered user straight to a verified, role-bearing state via
  // the injected userModel, then goes through the real /auth/login endpoint
  // to obtain an access token. This is a legitimate shortcut here (unlike
  // the OTP-flow-required registerAndVerify helper used in
  // properties.e2e-spec.ts / workspace.e2e-spec.ts): it doesn't fabricate
  // JWT contents directly, it just seeds DB state and lets AuthService.login
  // bake the role claim in from whatever is on the user record at login
  // time (see AuthService.login).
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
    teamMemberModel = moduleRef.get(getModelToken(TeamMember.name));
    planModel = moduleRef.get(getModelToken(Plan.name));

    adminToken = await registerAndLogin(
      'Admin User',
      'admin@bethy.app',
      Role.ADMIN,
    );
    memberToken = await registerAndLogin('Member User', 'member@bethy.app');

    const adminUser = await userModel.findOne({ email: 'admin@bethy.app' });
    const teamMember = await teamMemberModel.create({
      userId: adminUser!._id,
      jobTitle: 'Property Manager',
      department: Department.PROPERTY_MANAGEMENT,
      status: TeamMemberStatus.ONLINE,
      skills: ['Leasing', 'Negotiation'],
      role: Role.ADMIN,
      active: true,
    });
    teamMemberId = teamMember._id.toString();
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('lists team members, filterable by department', async () => {
    const res = await request(app.getHttpServer())
      .get('/team')
      .query({ department: 'Property Management' })
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(res.body).toHaveLength(1);
  });

  it('updates a team member profile as a Manager+', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/team/${teamMemberId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ jobTitle: 'Senior Property Manager' })
      .expect(200);
    expect((res.body as { jobTitle: string }).jobTitle).toBe(
      'Senior Property Manager',
    );
  });

  it('denies removing a team member for a Member role', async () => {
    await request(app.getHttpServer())
      .delete(`/team/${teamMemberId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);
  });

  it('allows removal by an Admin, deactivating without deleting the User', async () => {
    await request(app.getHttpServer())
      .delete(`/team/${teamMemberId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const stillExists = await userModel.findOne({ email: 'admin@bethy.app' });
    expect(stillExists).not.toBeNull();

    const member = await teamMemberModel.findById(teamMemberId);
    expect(member?.active).toBe(false);
    expect(member?.role).toBe(Role.MEMBER);
  });

  describe('Team invites', () => {
    it('rejects invite creation for a non-Manager+ role', async () => {
      await request(app.getHttpServer())
        .post('/team/invites')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ email: 'new-hire@bethy.app', role: Role.MEMBER })
        .expect(403);
    });

    it('creates an invite as an Admin', async () => {
      const res = await request(app.getHttpServer())
        .post('/team/invites')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: 'new-hire@bethy.app', role: Role.MEMBER })
        .expect(201);
      const body = res.body as { token?: string };
      expect(body.token).toBeDefined();
    });

    it('accepts an invite and provisions a verified User + TeamMember with the invited role', async () => {
      const inviteRes = await request(app.getHttpServer())
        .post('/team/invites')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: 'second-hire@bethy.app', role: Role.MEMBER })
        .expect(201);
      const inviteBody = inviteRes.body as { token: string };

      const acceptRes = await request(app.getHttpServer())
        .post('/team/invites/accept')
        .send({
          token: inviteBody.token,
          name: 'Second Hire',
          password: 'password123',
          jobTitle: 'Leasing Agent',
          department: 'Leasing',
        })
        .expect(201);

      const acceptBody = acceptRes.body as { accessToken?: string };
      expect(acceptBody.accessToken).toBeDefined();

      const createdUser = await userModel.findOne({
        email: 'second-hire@bethy.app',
      });
      expect(createdUser?.isEmailVerified).toBe(true);

      const createdMember = await teamMemberModel.findOne({
        userId: createdUser!._id,
      });
      expect(createdMember?.role).toBe(Role.MEMBER);
    });

    it('rejects invite creation that would exceed the plan team cap with a 409', async () => {
      // No Subscription document is ever created in this test file, so
      // BillingLimitsService.getActivePlan() falls back to the `pro`-keyed
      // Plan (see billing-limits.service.ts). Seeding just that Plan is
      // therefore enough to exercise the real cap-enforcement path.
      const currentActiveMembers = await teamMemberModel.countDocuments({
        active: true,
      });

      await planModel.findOneAndUpdate(
        { key: 'pro' },
        {
          $set: {
            key: 'pro',
            name: 'Pro',
            price: 49,
            period: 'month',
            unitCap: null,
            teamCap: currentActiveMembers,
          },
        },
        { upsert: true },
      );

      const res = await request(app.getHttpServer())
        .post('/team/invites')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: 'over-cap-hire@bethy.app', role: Role.MEMBER })
        .expect(409);

      expect(res.body).toEqual(
        expect.objectContaining({ statusCode: 409, error: 'Conflict' }),
      );
    });
  });
});
