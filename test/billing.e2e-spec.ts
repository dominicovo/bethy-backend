import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';
import { PlanDocument } from '../src/modules/billing/schemas/plan.schema';
import { seedPlans } from '../src/modules/billing/seed-plans';
import { PropertiesService } from '../src/modules/properties/properties.service';
import { TeamService } from '../src/modules/team/team.service';

const mockSessionsCreate = jest.fn();
const mockConstructEvent = jest.fn();

// The `stripe` SDK is mocked at the module level so no test ever calls the real
// Stripe API — StripeService is exercised through real DI, only the network edge is stubbed.
jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    checkout: { sessions: { create: mockSessionsCreate } },
    webhooks: { constructEvent: mockConstructEvent },
  }));
});

describe('Billing (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let ownerToken: string;
  let memberToken: string;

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
    // StripeService lazily constructs the real Stripe SDK client on first
    // use, but that constructor is entirely replaced by the jest.mock('stripe', ...)
    // above, so these values are never validated against a real account —
    // they just need to be non-empty. `priceIdFor`, however, is real
    // business logic (not mocked) that reads these price IDs straight out
    // of ConfigService, so it throws "No Stripe price configured" for any
    // plan/cycle left unset — hence every combination is set here.
    process.env.STRIPE_SECRET_KEY ??= 'sk_test_dummy';
    process.env.STRIPE_WEBHOOK_SECRET ??= 'whsec_test_dummy';
    process.env.STRIPE_PRICE_PRO_MONTHLY ??= 'price_pro_monthly';
    process.env.STRIPE_PRICE_PRO_YEARLY ??= 'price_pro_yearly';
    process.env.STRIPE_PRICE_BUSINESS_MONTHLY ??= 'price_business_monthly';
    process.env.STRIPE_PRICE_BUSINESS_YEARLY ??= 'price_business_yearly';
    process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY ??= 'price_enterprise_monthly';
    process.env.STRIPE_PRICE_ENTERPRISE_YEARLY ??= 'price_enterprise_yearly';

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PropertiesService)
      .useValue({ countUnits: jest.fn().mockResolvedValue(3) })
      .overrideProvider(TeamService)
      .useValue({ countActiveMembers: jest.fn().mockResolvedValue(1) })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    const planModel = moduleRef.get<Model<PlanDocument>>(getModelToken('Plan'));
    await seedPlans(planModel);

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const owner = await usersService.create({
      name: 'Owner',
      email: 'owner@bethy.app',
      passwordHash: 'x',
      isEmailVerified: true,
    });
    await usersService.updateRole(owner._id.toString(), Role.OWNER);

    const member = await usersService.create({
      name: 'Member',
      email: 'member@bethy.app',
      passwordHash: 'x',
      isEmailVerified: true,
    });

    ownerToken = (
      await authService.issueTokens(
        owner._id.toString(),
        owner.email,
        Role.OWNER,
      )
    ).accessToken;
    memberToken = (
      await authService.issueTokens(
        member._id.toString(),
        member.email,
        Role.MEMBER,
      )
    ).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('lists the three seeded plans without authentication', async () => {
    const res = await request(app.getHttpServer())
      .get('/billing/plans')
      .expect(200);
    expect(
      (res.body as Array<{ key: string }>).map((p) => p.key).sort(),
    ).toEqual(['business', 'enterprise', 'pro']);
  });

  it('returns the default Pro subscription with computed usage', async () => {
    const res = await request(app.getHttpServer())
      .get('/billing/subscription')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    const body = res.body as { plan: { key: string }; usage: unknown };
    expect(body.plan.key).toBe('pro');
    expect(body.usage).toEqual({ units: 3, teamMembers: 1 });
  });

  it('denies POST /billing/checkout for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/billing/checkout')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ planKey: 'business', billingCycle: 'monthly' })
      .expect(403);
  });

  it('returns a Stripe Checkout URL for an Owner role', async () => {
    mockSessionsCreate.mockResolvedValue({
      url: 'https://checkout.stripe.com/session/test',
    });

    const res = await request(app.getHttpServer())
      .post('/billing/checkout')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planKey: 'business', billingCycle: 'monthly' })
      .expect(201);

    expect((res.body as { url: string }).url).toBe(
      'https://checkout.stripe.com/session/test',
    );
  });

  it('processes a checkout.session.completed webhook and activates the subscription', async () => {
    mockConstructEvent.mockReturnValue({
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: 'cus_test',
          subscription: 'sub_test',
          metadata: { planKey: 'business', billingCycle: 'monthly' },
        },
      },
    });

    await request(app.getHttpServer())
      .post('/billing/webhook')
      .set('stripe-signature', 'test-signature')
      .send({ any: 'payload' })
      .expect(201);

    const res = await request(app.getHttpServer())
      .get('/billing/subscription')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    const body = res.body as {
      subscription: { status: string };
      plan: { key: string };
    };
    expect(body.subscription.status).toBe('active');
    expect(body.plan.key).toBe('business');
  });

  it('lists invoices for an authenticated user (empty until a webhook records one)', async () => {
    const res = await request(app.getHttpServer())
      .get('/billing/invoices')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
  });
});
