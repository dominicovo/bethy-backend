import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';

describe('ProjectTaskModule (e2e)', () => {
  let app: INestApplication<App>;
  let mongod: MongoMemoryServer;
  let memberToken: string;
  let projectId: string;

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
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    // This test isn't about the auth flow itself, so it skips the
    // register/OTP/login round trip and seeds a verified user directly via
    // UsersService, then mints tokens via AuthService.issueTokens — the same
    // established shortcut used elsewhere for non-auth-focused e2e specs.
    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);
    const member = await usersService.create({
      name: 'Grace Hopper',
      email: 'grace@bethy.app',
      isEmailVerified: true,
    });
    memberToken = (
      await authService.issueTokens(
        member._id.toString(),
        member.email,
        member.role,
      )
    ).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('rejects an unauthenticated request', async () => {
    await request(app.getHttpServer()).get('/projects').expect(401);
  });

  it('runs the full project CRUD happy path for any authenticated member', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        name: 'Bethy Web',
        category: 'Web',
        description: 'Rebuild marketing site',
        priority: 'High',
        dueDate: '2026-09-01T00:00:00.000Z',
      })
      .expect(201);
    const createBody = createRes.body as { _id: string; status: string };
    projectId = createBody._id;
    expect(createBody.status).toBe('Not Started');

    await request(app.getHttpServer())
      .get('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    const updateRes = await request(app.getHttpServer())
      .patch(`/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'In Progress' })
      .expect(200);
    const updateBody = updateRes.body as { status: string };
    expect(updateBody.status).toBe('In Progress');

    await request(app.getHttpServer())
      .delete(`/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(404);
  });

  it('manages tasks nested under a project', async () => {
    const projectRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        name: 'Bethy Mobile',
        category: 'Product',
        description: 'App v2',
        priority: 'Medium',
        dueDate: '2026-10-01T00:00:00.000Z',
      })
      .expect(201);
    const nestedProjectId = (projectRes.body as { _id: string })._id;

    const taskRes = await request(app.getHttpServer())
      .post(`/projects/${nestedProjectId}/tasks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ text: 'Draft onboarding flow' })
      .expect(201);
    const taskBody = taskRes.body as { _id: string; done: boolean };
    expect(taskBody.done).toBe(false);
    const taskId = taskBody._id;

    const listRes = await request(app.getHttpServer())
      .get(`/projects/${nestedProjectId}/tasks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(listRes.body).toHaveLength(1);

    const toggleRes = await request(app.getHttpServer())
      .patch(`/projects/${nestedProjectId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ done: true })
      .expect(200);
    const toggleBody = toggleRes.body as { done: boolean };
    expect(toggleBody.done).toBe(true);

    await request(app.getHttpServer())
      .delete(`/projects/${nestedProjectId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/projects/${nestedProjectId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ done: true })
      .expect(404);
  });

  it('404s when adding a task under a non-existent project', async () => {
    await request(app.getHttpServer())
      .post('/projects/64b7f9f9f9f9f9f9f9f9f9f9/tasks')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ text: 'Should not be created' })
      .expect(404);
  });

  it("404s when mutating a task through a different project's URL", async () => {
    const projectARes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        name: 'Project A',
        category: 'Web',
        description: 'First project',
        priority: 'Low',
        dueDate: '2026-11-01T00:00:00.000Z',
      })
      .expect(201);
    const projectAId = (projectARes.body as { _id: string })._id;

    const projectBRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        name: 'Project B',
        category: 'Web',
        description: 'Second project',
        priority: 'Low',
        dueDate: '2026-11-01T00:00:00.000Z',
      })
      .expect(201);
    const projectBId = (projectBRes.body as { _id: string })._id;

    const taskRes = await request(app.getHttpServer())
      .post(`/projects/${projectAId}/tasks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ text: 'Belongs to project A' })
      .expect(201);
    const taskId = (taskRes.body as { _id: string })._id;

    await request(app.getHttpServer())
      .patch(`/projects/${projectBId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ done: true })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/projects/${projectBId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(404);
  });

  it('adds and lists comments nested under a project, authored by the caller', async () => {
    const projectRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        name: 'Bethy Data',
        category: 'Data',
        description: 'Warehouse',
        priority: 'Low',
        dueDate: '2026-11-01T00:00:00.000Z',
      })
      .expect(201);
    const nestedProjectId = (projectRes.body as { _id: string })._id;

    const commentRes = await request(app.getHttpServer())
      .post(`/projects/${nestedProjectId}/comments`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ text: 'Kicking this off' })
      .expect(201);
    const commentBody = commentRes.body as {
      text: string;
      authorId: string;
    };
    expect(commentBody.text).toBe('Kicking this off');
    expect(commentBody.authorId).toBeDefined();

    const listRes = await request(app.getHttpServer())
      .get(`/projects/${nestedProjectId}/comments`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(listRes.body).toHaveLength(1);
    expect((listRes.body as { text: string }[])[0].text).toBe(
      'Kicking this off',
    );
  });

  it('404s when adding a comment under a non-existent project', async () => {
    await request(app.getHttpServer())
      .post('/projects/64b7f9f9f9f9f9f9f9f9f9f9/comments')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ text: 'Should not be created' })
      .expect(404);
  });

  it('rejects a client-supplied authorId on comment creation', async () => {
    const projectRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        name: 'Bethy Security',
        category: 'Backend',
        description: 'Hardening',
        priority: 'Low',
        dueDate: '2026-11-01T00:00:00.000Z',
      })
      .expect(201);
    const nestedProjectId = (projectRes.body as { _id: string })._id;

    await request(app.getHttpServer())
      .post(`/projects/${nestedProjectId}/comments`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ text: 'Nice try', authorId: '64b7f9f9f9f9f9f9f9f9f9f9' })
      .expect(400);
  });
});
