# Bethy Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the real NestJS + MongoDB/Mongoose + Cloudinary backend for the Bethy property-management SaaS, replacing the frontend's current localStorage-based mock data layer, per `backend/context.md`.

**Architecture:** NestJS modular monolith, one module per business domain, JWT+OTP+Google auth with full RBAC (Owner/Admin/Manager/Member), Cloudinary for all file storage, Stripe for billing, Claude for the AI assistant, Resend for transactional email. REST only (no WebSockets) for v1.

**Tech Stack:** NestJS 11, MongoDB + Mongoose (`@nestjs/mongoose`), `@nestjs/jwt` + `passport-jwt` + `passport-google-oauth20`, `bcrypt`, `class-validator`/`class-transformer`, Cloudinary SDK, `stripe`, `@anthropic-ai/sdk`, `resend`, `@nestjs/swagger`, `@nestjs/throttler`, `helmet`, `mongodb-memory-server` (e2e tests), Jest + Supertest.

## Global Constraints

- NestJS 11.x, TypeScript (existing `tsconfig.json`/`tsconfig.build.json` strict settings apply to all new code).
- Follow the existing `eslint.config.mjs` / `.prettierrc` — run `npm run lint` and `npm run format` before every commit.
- Single-organization app: no `organizationId`/company field on any entity (see `context.md` §2).
- RBAC roles are exactly `Owner | Admin | Manager | Member` (`src/common/enums/role.enum.ts`) — no other role values anywhere.
- All file uploads go through `UploadModule`/Cloudinary — never store raw file bytes or base64 in MongoDB.
- All protected endpoints require `@UseGuards` via the global `JwtAuthGuard` (opt out with `@Public()`) and declare `@Roles(...)` where access should be restricted per `context.md` §3.
- Every module: unit tests for services (mocked Mongoose Model), e2e tests for controllers (`mongodb-memory-server` + Supertest), at minimum one full CRUD happy path + one RBAC-denied case per protected module.
- Error responses always shaped `{ statusCode, message, error }` via the global `HttpExceptionFilter`.
- No placeholder/mock business logic left behind — every endpoint in `context.md` must be really implemented, not stubbed.

## Conventions (apply to every task in this plan)

**Folder structure**, one module per business domain under `src/modules/<domain>/`:
```
src/modules/<domain>/
  <domain>.module.ts
  <domain>.controller.ts
  <domain>.service.ts
  <domain>.service.spec.ts
  schemas/<entity>.schema.ts       # @Schema()/@Prop() Mongoose classes
  dto/create-<entity>.dto.ts       # class-validator DTOs
  dto/update-<entity>.dto.ts       # PartialType(CreateXDto) from @nestjs/mapped-types
test/<domain>.e2e-spec.ts          # e2e tests live at repo root test/, not inside src/
```

**`src/common/`** (built in Phase 1, reused by every later phase):
```
src/common/enums/role.enum.ts
src/common/guards/jwt-auth.guard.ts
src/common/guards/roles.guard.ts
src/common/decorators/roles.decorator.ts       # @Roles(...roles: Role[])
src/common/decorators/public.decorator.ts      # @Public() to bypass JwtAuthGuard
src/common/decorators/current-user.decorator.ts # @CurrentUser() param decorator
src/common/filters/http-exception.filter.ts
src/common/exceptions/*.exception.ts           # domain-specific exceptions
```

**Testing:**
- Unit: `<domain>.service.spec.ts` mocks the Mongoose Model via `getModelToken('<Entity>')` + `jest.fn()` per method used. Run: `npm run test -- src/modules/<domain>`
- E2E: `test/<domain>.e2e-spec.ts` boots the full app with `mongodb-memory-server`, hits real HTTP routes via Supertest. Run: `npm run test:e2e -- test/<domain>.e2e-spec.ts`

**Auth wiring:** `JwtAuthGuard` is registered globally via `APP_GUARD` in `AppModule` (Phase 1 Task 8) — every route is protected by default; use `@Public()` to exempt (login, register, OTP endpoints, Google OAuth callback, Stripe webhook). `RolesGuard` reads `@Roles(Role.ADMIN, ...)` metadata and checks `req.user.role`; omit `@Roles()` to allow any authenticated user.

---

# Phase 1: Foundation

Everything in Phases 2-5 depends on this phase: project config, common guards/filters, Users, Auth, Uploads, Workspace/Settings.

### Task 1: Project bootstrap & config

**Files:**
- Modify: `backend/package.json` (add dependencies)
- Create: `backend/.env.example`
- Create: `backend/src/config/configuration.ts`
- Modify: `backend/src/app.module.ts`
- Modify: `backend/src/main.ts`
- Test: `backend/test/app.e2e-spec.ts` (existing file — update health check)

**Interfaces:**
- Produces: `ConfigModule` (global, via `@nestjs/config`) with typed `configuration()` factory exposing `{ port, mongoUri, jwt: { accessSecret, accessExpiresIn, refreshSecret, refreshExpiresIn }, cloudinary: {...}, stripe: {...}, resend: {...}, anthropic: {...}, google: {...}, corsOrigin }`. All later tasks read config via `ConfigService.get('key.subkey')`.

- [ ] **Step 1: Install dependencies**

Run:
```bash
cd backend
npm install @nestjs/config @nestjs/mongoose mongoose @nestjs/jwt @nestjs/passport passport passport-jwt passport-google-oauth20 bcrypt class-validator class-transformer @nestjs/mapped-types @nestjs/swagger @nestjs/throttler helmet cloudinary stripe @anthropic-ai/sdk resend
npm install -D @types/passport-jwt @types/passport-google-oauth20 @types/bcrypt mongodb-memory-server
```

- [ ] **Step 2: Create `.env.example`**

```
PORT=3001
MONGO_URI=mongodb://localhost:27017/bethy
JWT_ACCESS_SECRET=changeme-access-secret
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_SECRET=changeme-refresh-secret
JWT_REFRESH_EXPIRES_IN=30d
CORS_ORIGIN=http://localhost:3000
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
RESEND_API_KEY=
RESEND_FROM_EMAIL=no-reply@bethy.app
ANTHROPIC_API_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://localhost:3001/auth/google/callback
```

- [ ] **Step 3: Write `src/config/configuration.ts`**

```typescript
export default () => ({
  port: parseInt(process.env.PORT ?? '3001', 10),
  mongoUri: process.env.MONGO_URI ?? 'mongodb://localhost:27017/bethy',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  },
  resend: {
    apiKey: process.env.RESEND_API_KEY,
    fromEmail: process.env.RESEND_FROM_EMAIL ?? 'no-reply@bethy.app',
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY,
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackUrl: process.env.GOOGLE_CALLBACK_URL,
  },
});
```

- [ ] **Step 4: Wire `ConfigModule` and `MongooseModule` into `app.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerModule } from '@nestjs/throttler';
import configuration from './config/configuration';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ uri: config.get<string>('mongoUri') }),
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
```

- [ ] **Step 5: Harden `main.ts`**

```typescript
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(helmet());
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000', credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));

  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Bethy API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
```

- [ ] **Step 6: Run the existing e2e test to confirm the app still boots**

Run: `npm run test:e2e -- test/app.e2e-spec.ts`
Expected: PASS (existing `GET /` health check still returns 200)

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json .env.example src/config src/app.module.ts src/main.ts
git commit -m "chore: bootstrap config, mongoose, validation, swagger, security middleware"
```

---

### Task 2: Common building blocks (Role enum, guards scaffolding, exception filter)

**Files:**
- Create: `backend/src/common/enums/role.enum.ts`
- Create: `backend/src/common/decorators/roles.decorator.ts`
- Create: `backend/src/common/decorators/public.decorator.ts`
- Create: `backend/src/common/decorators/current-user.decorator.ts`
- Create: `backend/src/common/filters/http-exception.filter.ts`
- Create: `backend/src/common/filters/http-exception.filter.spec.ts`
- Modify: `backend/src/main.ts` (register global filter)

**Interfaces:**
- Produces: `Role` enum (`OWNER`, `ADMIN`, `MANAGER`, `MEMBER`); `@Roles(...roles: Role[])`; `@Public()`; `@CurrentUser()` (returns `req.user`, typed as `{ userId: string; email: string; role: Role }`); `HttpExceptionFilter` catching `HttpException` → `{ statusCode, message, error }`.

- [ ] **Step 1: Write `role.enum.ts`**

```typescript
export enum Role {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  MEMBER = 'MEMBER',
}
```

- [ ] **Step 2: Write `roles.decorator.ts` and `public.decorator.ts`**

```typescript
// src/common/decorators/roles.decorator.ts
import { SetMetadata } from '@nestjs/common';
import { Role } from '../enums/role.enum';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
```

```typescript
// src/common/decorators/public.decorator.ts
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

- [ ] **Step 3: Write `current-user.decorator.ts`**

```typescript
import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  role: string;
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);
```

- [ ] **Step 4: Write the failing test for `HttpExceptionFilter`**

```typescript
// src/common/filters/http-exception.filter.spec.ts
import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  it('formats the response as { statusCode, message, error }', () => {
    const filter = new HttpExceptionFilter();
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ url: '/test' }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new HttpException('Not found', HttpStatus.NOT_FOUND), host);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({
      statusCode: 404,
      message: 'Not found',
      error: 'Not Found',
    });
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npm run test -- src/common/filters/http-exception.filter.spec.ts`
Expected: FAIL with "Cannot find module './http-exception.filter'"

- [ ] **Step 6: Implement `http-exception.filter.ts`**

```typescript
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';

@Catch(HttpException)
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const status = exception.getStatus();
    const body = exception.getResponse();
    const message = typeof body === 'string' ? body : (body as any).message;

    response.status(status).json({
      statusCode: status,
      message,
      error: HttpStatus[status]?.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) ?? exception.name,
    });
  }
}
```

Note: for `HttpStatus.NOT_FOUND` (404) this produces `error: "Not Found"` matching the test above.

- [ ] **Step 7: Run test to verify it passes**

Run: `npm run test -- src/common/filters/http-exception.filter.spec.ts`
Expected: PASS

- [ ] **Step 8: Register the filter globally in `main.ts`**

```typescript
// add to main.ts, after ValidationPipe setup
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
// ...
app.useGlobalFilters(new HttpExceptionFilter());
```

- [ ] **Step 9: Commit**

```bash
git add src/common
git commit -m "feat: add Role enum, Roles/Public/CurrentUser decorators, global exception filter"
```

---

### Task 3: Users module (schema, DTOs, service)

**Files:**
- Create: `backend/src/modules/users/schemas/user.schema.ts`
- Create: `backend/src/modules/users/dto/create-user.dto.ts`
- Create: `backend/src/modules/users/dto/update-user.dto.ts`
- Create: `backend/src/modules/users/users.service.ts`
- Create: `backend/src/modules/users/users.service.spec.ts`
- Create: `backend/src/modules/users/users.module.ts`

**Interfaces:**
- Produces: `User` schema/document type with fields `name, email, passwordHash?, avatarUrl?, role: Role, phone?, city?, address?, country?, username?, bio?, theme, isEmailVerified, googleId?`. `UsersService.create(dto): Promise<UserDocument>`, `findByEmail(email): Promise<UserDocument | null>`, `findById(id): Promise<UserDocument | null>`, `update(id, dto): Promise<UserDocument>`, `markEmailVerified(id): Promise<void>`.
- Consumed by: Auth module (Task 4-7), every other module's `@CurrentUser()` resolution.

- [ ] **Step 1: Write `user.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { Role } from '../../../common/enums/role.enum';

export type UserDocument = User & Document;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop()
  passwordHash?: string;

  @Prop()
  avatarUrl?: string;

  @Prop({ type: String, enum: Role, default: Role.MEMBER })
  role: Role;

  @Prop() phone?: string;
  @Prop() city?: string;
  @Prop() address?: string;
  @Prop() country?: string;
  @Prop() username?: string;
  @Prop() bio?: string;

  @Prop({ default: 'system' })
  theme: 'light' | 'dark' | 'system';

  @Prop({ default: false })
  isEmailVerified: boolean;

  @Prop()
  googleId?: string;
}

export const UserSchema = SchemaFactory.createForClass(User);
```

- [ ] **Step 2: Write `create-user.dto.ts` and `update-user.dto.ts`**

```typescript
// dto/create-user.dto.ts
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

export class CreateUserDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsOptional() @IsString() @MinLength(8) password?: string;
  @IsOptional() @IsString() googleId?: string;
}
```

```typescript
// dto/update-user.dto.ts
import { PartialType, OmitType } from '@nestjs/mapped-types';
import { CreateUserDto } from './create-user.dto';

export class UpdateUserDto extends PartialType(
  OmitType(CreateUserDto, ['email', 'password'] as const),
) {}
```

- [ ] **Step 3: Write the failing test for `UsersService.create`**

```typescript
// users.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { UsersService } from './users.service';
import { User } from './schemas/user.schema';

describe('UsersService', () => {
  let service: UsersService;
  const mockModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [UsersService, { provide: getModelToken(User.name), useValue: mockModel }],
    }).compile();
    service = module.get(UsersService);
    jest.clearAllMocks();
  });

  it('creates a user with the given fields', async () => {
    mockModel.create.mockResolvedValue({ _id: '1', name: 'Ada', email: 'ada@bethy.app' });

    const result = await service.create({ name: 'Ada', email: 'ada@bethy.app' } as any);

    expect(mockModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Ada', email: 'ada@bethy.app' }),
    );
    expect(result.email).toBe('ada@bethy.app');
  });

  it('finds a user by email', async () => {
    mockModel.findOne.mockResolvedValue({ _id: '1', email: 'ada@bethy.app' });
    const result = await service.findByEmail('ada@bethy.app');
    expect(mockModel.findOne).toHaveBeenCalledWith({ email: 'ada@bethy.app' });
    expect(result?.email).toBe('ada@bethy.app');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/users/users.service.spec.ts`
Expected: FAIL with "Cannot find module './users.service'"

- [ ] **Step 5: Implement `users.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from './schemas/user.schema';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private userModel: Model<UserDocument>) {}

  create(dto: Partial<User>): Promise<UserDocument> {
    return this.userModel.create(dto);
  }

  findByEmail(email: string): Promise<UserDocument | null> {
    return this.userModel.findOne({ email }).exec();
  }

  findById(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id).exec();
  }

  update(id: string, dto: UpdateUserDto): Promise<UserDocument | null> {
    return this.userModel.findByIdAndUpdate(id, dto, { new: true }).exec();
  }

  async markEmailVerified(id: string): Promise<void> {
    await this.userModel.findByIdAndUpdate(id, { isEmailVerified: true }).exec();
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/users/users.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `users.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from './schemas/user.schema';
import { UsersService } from './users.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
```

- [ ] **Step 8: Register `UsersModule` in `app.module.ts` imports**

- [ ] **Step 9: Commit**

```bash
git add src/modules/users src/app.module.ts
git commit -m "feat: add Users module with schema, DTOs, and service"
```

---

### Task 4: Auth — register/login with JWT access+refresh

**Files:**
- Create: `backend/src/modules/auth/dto/register.dto.ts`
- Create: `backend/src/modules/auth/dto/login.dto.ts`
- Create: `backend/src/modules/auth/schemas/refresh-token.schema.ts`
- Create: `backend/src/modules/auth/auth.service.ts`
- Create: `backend/src/modules/auth/auth.service.spec.ts`
- Create: `backend/src/modules/auth/auth.controller.ts`
- Create: `backend/src/modules/auth/auth.module.ts`
- Create: `backend/test/auth.e2e-spec.ts`

**Interfaces:**
- Consumes: `UsersService` (Task 3) — `create`, `findByEmail`.
- Produces: `AuthService.register(dto): Promise<{ userId: string }>` (creates user with `isEmailVerified: false`, triggers OTP in Task 5 — for this task, register just creates the user), `AuthService.login(dto): Promise<{ accessToken: string; refreshToken: string }>`, `AuthService.issueTokens(user): { accessToken, refreshToken }`. `POST /auth/register`, `POST /auth/login` (both `@Public()`).

- [ ] **Step 1: Write `register.dto.ts` and `login.dto.ts`**

```typescript
// dto/register.dto.ts
import { IsEmail, IsString, MinLength } from 'class-validator';

export class RegisterDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) password: string;
}
```

```typescript
// dto/login.dto.ts
import { IsBoolean, IsEmail, IsOptional, IsString } from 'class-validator';

export class LoginDto {
  @IsEmail() email: string;
  @IsString() password: string;
  @IsOptional() @IsBoolean() rememberMe?: boolean;
}
```

- [ ] **Step 2: Write `refresh-token.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type RefreshTokenDocument = RefreshToken & Document;

@Schema({ timestamps: true })
export class RefreshToken {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  tokenHash: string;

  @Prop() deviceInfo?: string;
  @Prop() ipAddress?: string;
  @Prop() userAgent?: string;
  @Prop({ default: () => new Date() }) lastActiveAt: Date;
  @Prop({ default: false }) revoked: boolean;
}

export const RefreshTokenSchema = SchemaFactory.createForClass(RefreshToken);
```

- [ ] **Step 3: Write the failing test for `AuthService.login`**

```typescript
// auth.service.spec.ts
import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { RefreshToken } from './schemas/refresh-token.schema';

describe('AuthService.login', () => {
  let service: AuthService;
  const usersService = { findByEmail: jest.fn(), create: jest.fn() };
  const jwtService = { sign: jest.fn().mockReturnValue('signed-token') };
  const refreshTokenModel = { create: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: getModelToken(RefreshToken.name), useValue: refreshTokenModel },
      ],
    }).compile();
    service = module.get(AuthService);
    jest.clearAllMocks();
  });

  it('returns tokens for valid credentials', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 10);
    usersService.findByEmail.mockResolvedValue({
      _id: '1', email: 'ada@bethy.app', role: 'MEMBER', passwordHash, isEmailVerified: true,
    });
    refreshTokenModel.create.mockResolvedValue({});

    const result = await service.login({ email: 'ada@bethy.app', password: 'correct-password' });

    expect(result.accessToken).toBe('signed-token');
    expect(result.refreshToken).toBeDefined();
  });

  it('throws UnauthorizedException for wrong password', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 10);
    usersService.findByEmail.mockResolvedValue({ _id: '1', email: 'ada@bethy.app', passwordHash });

    await expect(service.login({ email: 'ada@bethy.app', password: 'wrong' }))
      .rejects.toThrow(UnauthorizedException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: FAIL with "Cannot find module './auth.service'"

- [ ] **Step 5: Implement `auth.service.ts`**

```typescript
import { Injectable, ConflictException, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshToken, RefreshTokenDocument } from './schemas/refresh-token.schema';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    @InjectModel(RefreshToken.name) private refreshTokenModel: Model<RefreshTokenDocument>,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) throw new ConflictException('Email already registered');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.usersService.create({
      name: dto.name,
      email: dto.email,
      passwordHash,
      isEmailVerified: false,
    } as any);
    return { userId: user._id.toString() };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user || !user.passwordHash) throw new UnauthorizedException('Invalid credentials');

    const matches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!matches) throw new UnauthorizedException('Invalid credentials');

    return this.issueTokens(user._id.toString(), user.email, user.role, dto.rememberMe);
  }

  async issueTokens(userId: string, email: string, role: string, rememberMe = false) {
    const accessToken = this.jwtService.sign(
      { sub: userId, email, role },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m' },
    );
    const refreshToken = this.jwtService.sign(
      { sub: userId },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: rememberMe ? '90d' : (process.env.JWT_REFRESH_EXPIRES_IN ?? '30d'),
      },
    );
    const tokenHash = await bcrypt.hash(refreshToken, 10);
    await this.refreshTokenModel.create({ userId, tokenHash });

    return { accessToken, refreshToken };
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `auth.controller.ts`**

```typescript
import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }
}
```

- [ ] **Step 8: Write `auth.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../users/users.module';
import { RefreshToken, RefreshTokenSchema } from './schemas/refresh-token.schema';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';

@Module({
  imports: [
    UsersModule,
    JwtModule.register({}),
    MongooseModule.forFeature([{ name: RefreshToken.name, schema: RefreshTokenSchema }]),
  ],
  providers: [AuthService],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
```

Register `AuthModule` in `app.module.ts` imports.

- [ ] **Step 9: Write the e2e happy-path test**

```typescript
// test/auth.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('registers then logs in a user', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'Ada Lovelace', email: 'ada@bethy.app', password: 'password123' })
      .expect(201);

    // Note: login will fail email-verification checks once Task 5 adds that guard;
    // for this task's scope, login only checks password validity.
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'ada@bethy.app', password: 'password123' })
      .expect(201);

    expect(res.body.accessToken).toBeDefined();
    expect(res.body.refreshToken).toBeDefined();
  });
});
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/auth.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/auth src/app.module.ts test/auth.e2e-spec.ts
git commit -m "feat: add register/login with JWT access+refresh tokens"
```

---

### Task 5: Auth — email OTP (signup verification + password reset)

**Files:**
- Create: `backend/src/modules/auth/schemas/otp-code.schema.ts`
- Create: `backend/src/modules/auth/dto/verify-otp.dto.ts`
- Create: `backend/src/modules/auth/dto/request-otp.dto.ts`
- Create: `backend/src/modules/auth/dto/reset-password.dto.ts`
- Create: `backend/src/modules/mail/mail.service.ts`
- Create: `backend/src/modules/mail/mail.module.ts`
- Modify: `backend/src/modules/auth/auth.service.ts` (add OTP methods; `login` now rejects unverified users)
- Modify: `backend/src/modules/auth/auth.controller.ts` (add OTP endpoints)
- Modify: `backend/src/modules/auth/auth.module.ts`
- Modify: `backend/src/modules/auth/auth.service.spec.ts` (add OTP + gated-login tests)

**Interfaces:**
- Consumes: `AuthService.issueTokens` (Task 4).
- Produces: `MailService.sendOtpEmail(to: string, code: string): Promise<void>` (used by later invite emails too — Task in Phase 2 Team module reuses this). `AuthService.requestOtp({ email, purpose }): Promise<void>`, `verifyOtp({ email, code, purpose }): Promise<{ accessToken, refreshToken } | { resetToken: string }>`, `resetPassword({ resetToken, newPassword }): Promise<void>`. Endpoints: `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/reset-password` (all `@Public()`).

- [ ] **Step 1: Write `otp-code.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type OtpCodeDocument = OtpCode & Document;

@Schema({ timestamps: true })
export class OtpCode {
  @Prop({ required: true, lowercase: true }) email: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true, enum: ['signup', 'reset'] }) purpose: 'signup' | 'reset';
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ default: false }) consumed: boolean;
}

export const OtpCodeSchema = SchemaFactory.createForClass(OtpCode);
```

- [ ] **Step 2: Write `MailService` (Resend wrapper)**

```typescript
// src/modules/mail/mail.service.ts
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class MailService {
  private resend: Resend;

  constructor(private config: ConfigService) {
    this.resend = new Resend(this.config.get<string>('resend.apiKey'));
  }

  async sendOtpEmail(to: string, code: string): Promise<void> {
    await this.resend.emails.send({
      from: this.config.get<string>('resend.fromEmail')!,
      to,
      subject: 'Your Bethy verification code',
      html: `<p>Your verification code is <strong>${code}</strong>. It expires in 10 minutes.</p>`,
    });
  }

  async sendInviteEmail(to: string, inviteUrl: string): Promise<void> {
    await this.resend.emails.send({
      from: this.config.get<string>('resend.fromEmail')!,
      to,
      subject: "You've been invited to Bethy",
      html: `<p>You've been invited to join a team on Bethy. <a href="${inviteUrl}">Accept your invite</a>.</p>`,
    });
  }
}
```

```typescript
// src/modules/mail/mail.module.ts
import { Module } from '@nestjs/common';
import { MailService } from './mail.service';

@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
```

- [ ] **Step 3: Write DTOs**

```typescript
// dto/request-otp.dto.ts
import { IsEmail, IsIn } from 'class-validator';
export class RequestOtpDto {
  @IsEmail() email: string;
  @IsIn(['signup', 'reset']) purpose: 'signup' | 'reset';
}
```

```typescript
// dto/verify-otp.dto.ts
import { IsEmail, IsIn, IsString, Length } from 'class-validator';
export class VerifyOtpDto {
  @IsEmail() email: string;
  @IsString() @Length(6, 6) code: string;
  @IsIn(['signup', 'reset']) purpose: 'signup' | 'reset';
}
```

```typescript
// dto/reset-password.dto.ts
import { IsString, MinLength } from 'class-validator';
export class ResetPasswordDto {
  @IsString() resetToken: string;
  @IsString() @MinLength(8) newPassword: string;
}
```

- [ ] **Step 4: Write the failing test for OTP request/verify and gated login**

```typescript
// append to auth.service.spec.ts
describe('AuthService OTP flow', () => {
  // ...construct module the same way as the login describe block, additionally providing:
  // { provide: getModelToken(OtpCode.name), useValue: otpModel }
  // { provide: MailService, useValue: mailService }

  it('rejects login for an unverified user', async () => {
    usersService.findByEmail.mockResolvedValue({
      _id: '1', email: 'ada@bethy.app',
      passwordHash: await bcrypt.hash('password123', 10),
      isEmailVerified: false,
    });

    await expect(service.login({ email: 'ada@bethy.app', password: 'password123' }))
      .rejects.toThrow('Email not verified');
  });

  it('generates and emails a 6-digit OTP on request', async () => {
    otpModel.create.mockResolvedValue({});
    await service.requestOtp({ email: 'ada@bethy.app', purpose: 'signup' });

    expect(otpModel.create).toHaveBeenCalledWith(expect.objectContaining({
      email: 'ada@bethy.app', purpose: 'signup', consumed: false,
    }));
    expect(mailService.sendOtpEmail).toHaveBeenCalledWith('ada@bethy.app', expect.any(String));
  });

  it('verifies a correct signup OTP and returns tokens', async () => {
    otpModel.findOne.mockResolvedValue({
      _id: 'o1', code: '123456', consumed: false, expiresAt: new Date(Date.now() + 60000),
      save: jest.fn(),
    });
    usersService.findByEmail.mockResolvedValue({ _id: '1', email: 'ada@bethy.app', role: 'MEMBER' });
    usersService.markEmailVerified = jest.fn();

    const result = await service.verifyOtp({ email: 'ada@bethy.app', code: '123456', purpose: 'signup' });

    expect(usersService.markEmailVerified).toHaveBeenCalledWith('1');
    expect((result as any).accessToken).toBeDefined();
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: FAIL (methods `requestOtp`/`verifyOtp` don't exist yet, `login` doesn't check `isEmailVerified`)

- [ ] **Step 6: Extend `AuthService`**

```typescript
// additions to auth.service.ts
// constructor gains: @InjectModel(OtpCode.name) private otpModel: Model<OtpCodeDocument>, private mailService: MailService

async login(dto: LoginDto) {
  const user = await this.usersService.findByEmail(dto.email);
  if (!user || !user.passwordHash) throw new UnauthorizedException('Invalid credentials');
  const matches = await bcrypt.compare(dto.password, user.passwordHash);
  if (!matches) throw new UnauthorizedException('Invalid credentials');
  if (!user.isEmailVerified) throw new UnauthorizedException('Email not verified');
  return this.issueTokens(user._id.toString(), user.email, user.role, dto.rememberMe);
}

private generateCode(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

async requestOtp(dto: RequestOtpDto): Promise<void> {
  const code = this.generateCode();
  await this.otpModel.create({
    email: dto.email,
    code,
    purpose: dto.purpose,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    consumed: false,
  });
  await this.mailService.sendOtpEmail(dto.email, code);
}

async verifyOtp(dto: VerifyOtpDto) {
  const otp = await this.otpModel.findOne({
    email: dto.email, code: dto.code, purpose: dto.purpose, consumed: false,
  });
  if (!otp || otp.expiresAt < new Date()) {
    throw new UnauthorizedException('Invalid or expired code');
  }
  otp.consumed = true;
  await otp.save();

  if (dto.purpose === 'signup') {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) throw new UnauthorizedException('User not found');
    await this.usersService.markEmailVerified(user._id.toString());
    return this.issueTokens(user._id.toString(), user.email, user.role);
  }

  // purpose === 'reset': issue a short-lived reset token instead of logging in
  const resetToken = this.jwtService.sign(
    { email: dto.email, purpose: 'reset' },
    { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' },
  );
  return { resetToken };
}

async resetPassword(dto: ResetPasswordDto): Promise<void> {
  const payload = this.jwtService.verify(dto.resetToken, { secret: process.env.JWT_ACCESS_SECRET });
  if (payload.purpose !== 'reset') throw new UnauthorizedException('Invalid reset token');

  const user = await this.usersService.findByEmail(payload.email);
  if (!user) throw new UnauthorizedException('User not found');

  const passwordHash = await bcrypt.hash(dto.newPassword, 10);
  await this.usersService.update(user._id.toString(), { passwordHash } as any);
}
```

Also add `markEmailVerified` was already produced in Task 3; ensure it's exported.

- [ ] **Step 7: Run test to verify it passes**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: PASS

- [ ] **Step 8: Add controller endpoints**

```typescript
// additions to auth.controller.ts
@Public()
@Post('otp/request')
requestOtp(@Body() dto: RequestOtpDto) {
  return this.authService.requestOtp(dto);
}

@Public()
@Post('otp/verify')
verifyOtp(@Body() dto: VerifyOtpDto) {
  return this.authService.verifyOtp(dto);
}

@Public()
@Post('reset-password')
resetPassword(@Body() dto: ResetPasswordDto) {
  return this.authService.resetPassword(dto);
}
```

- [ ] **Step 9: Wire `OtpCode` schema and `MailModule` into `auth.module.ts`**

Add `MongooseModule.forFeature([{ name: OtpCode.name, schema: OtpCodeSchema }])` and import `MailModule` in `auth.module.ts` imports; add `MailService` is not a provider here, it comes from `MailModule`.

- [ ] **Step 10: Add e2e coverage for the full register → OTP verify → login flow**

Extend `test/auth.e2e-spec.ts`: after registering, since `MailService` calls the real Resend API, override `MailService` in the testing module with a mock (`sendOtpEmail: jest.fn()`), directly read the generated code back out of the in-memory Mongo via the `OtpCode` model injected into the test, call `/auth/otp/verify`, then confirm `/auth/login` now succeeds.

- [ ] **Step 11: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/auth.e2e-spec.ts`
Expected: PASS

- [ ] **Step 12: Commit**

```bash
git add src/modules/auth src/modules/mail
git commit -m "feat: add email OTP verification and password reset flow via Resend"
```

---

### Task 6: Auth — refresh token rotation & session management

**Files:**
- Create: `backend/src/modules/auth/dto/refresh-token.dto.ts`
- Modify: `backend/src/modules/auth/auth.service.ts` (add `refresh`, `listSessions`, `revokeSession`)
- Modify: `backend/src/modules/auth/auth.controller.ts` (add `/auth/refresh`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`)
- Modify: `backend/src/modules/auth/auth.service.spec.ts`

**Interfaces:**
- Consumes: `RefreshToken` schema (Task 4), `JwtAuthGuard`/`@CurrentUser()` (Task 8 — sessions endpoints are added here but only fully protected once Task 8 wires the global guard; until then rely on manual `@UseGuards(JwtAuthGuard)` since the guard class itself doesn't require global registration to be usable).
- Produces: `AuthService.refresh(refreshToken): Promise<{ accessToken, refreshToken }>` (rotates: revokes old, issues new), `listSessions(userId): Promise<RefreshTokenDocument[]>`, `revokeSession(userId, sessionId): Promise<void>`.

- [ ] **Step 1: Write `refresh-token.dto.ts`**

```typescript
import { IsString } from 'class-validator';
export class RefreshTokenDto {
  @IsString() refreshToken: string;
}
```

- [ ] **Step 2: Write the failing tests**

```typescript
// append to auth.service.spec.ts
describe('AuthService.refresh', () => {
  it('rotates a valid refresh token', async () => {
    jwtService.verify = jest.fn().mockReturnValue({ sub: '1' });
    refreshTokenModel.findOne = jest.fn().mockResolvedValue({
      _id: 'rt1', userId: '1', tokenHash: 'hash', revoked: false, save: jest.fn(),
    });
    (bcrypt.compare as any) = jest.fn().mockResolvedValue(true);
    usersService.findById = jest.fn().mockResolvedValue({ _id: '1', email: 'ada@bethy.app', role: 'MEMBER' });

    const result = await service.refresh('some.refresh.token');

    expect(result.accessToken).toBeDefined();
    expect(result.refreshToken).toBeDefined();
  });

  it('rejects a revoked refresh token', async () => {
    jwtService.verify = jest.fn().mockReturnValue({ sub: '1' });
    refreshTokenModel.findOne = jest.fn().mockResolvedValue(null);

    await expect(service.refresh('revoked.token')).rejects.toThrow(UnauthorizedException);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: FAIL ("service.refresh is not a function")

- [ ] **Step 4: Implement `refresh`, `listSessions`, `revokeSession` in `auth.service.ts`**

```typescript
async refresh(refreshToken: string) {
  let payload: { sub: string };
  try {
    payload = this.jwtService.verify(refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
  } catch {
    throw new UnauthorizedException('Invalid refresh token');
  }

  const candidates = await this.refreshTokenModel.find({ userId: payload.sub, revoked: false });
  let matched: RefreshTokenDocument | null = null;
  for (const candidate of candidates) {
    if (await bcrypt.compare(refreshToken, candidate.tokenHash)) { matched = candidate; break; }
  }
  if (!matched) throw new UnauthorizedException('Invalid refresh token');

  matched.revoked = true;
  await matched.save();

  const user = await this.usersService.findById(payload.sub);
  if (!user) throw new UnauthorizedException('User not found');

  return this.issueTokens(user._id.toString(), user.email, user.role);
}

async listSessions(userId: string) {
  return this.refreshTokenModel.find({ userId, revoked: false }).sort({ lastActiveAt: -1 }).exec();
}

async revokeSession(userId: string, sessionId: string): Promise<void> {
  await this.refreshTokenModel.updateOne({ _id: sessionId, userId }, { revoked: true }).exec();
}
```

(Adjust the test's mock shape for `findOne` vs `find` to match this real implementation — use `find` returning an array in both the test and implementation, as shown above.)

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Add controller endpoints**

```typescript
// additions to auth.controller.ts
import { UseGuards, Get, Delete, Param } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'; // created in Task 8
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Public()
@Post('refresh')
refresh(@Body() dto: RefreshTokenDto) {
  return this.authService.refresh(dto.refreshToken);
}

@UseGuards(JwtAuthGuard)
@Get('sessions')
listSessions(@CurrentUser() user: AuthenticatedUser) {
  return this.authService.listSessions(user.userId);
}

@UseGuards(JwtAuthGuard)
@Delete('sessions/:id')
revokeSession(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
  return this.authService.revokeSession(user.userId, id);
}
```

Note: `JwtAuthGuard` doesn't exist until Task 8. Since Task 8 comes right after this one in the same phase and nothing outside this module calls these endpoints yet, add the import now — Task 8's Step 1 creates the guard file this references, keeping the branch buildable by the end of Phase 1.

- [ ] **Step 7: Commit**

```bash
git add src/modules/auth
git commit -m "feat: add refresh token rotation and session list/revoke endpoints"
```

---

### Task 7: Auth — Google OAuth

**Files:**
- Create: `backend/src/modules/auth/strategies/google.strategy.ts`
- Modify: `backend/src/modules/auth/auth.service.ts` (add `loginWithGoogle`)
- Modify: `backend/src/modules/auth/auth.controller.ts` (add `/auth/google`, `/auth/google/callback`)
- Modify: `backend/src/modules/auth/auth.module.ts`
- Modify: `backend/src/modules/auth/auth.service.spec.ts`

**Interfaces:**
- Consumes: `UsersService.findByEmail`, `UsersService.create` (Task 3).
- Produces: `AuthService.loginWithGoogle(profile: { email, name, googleId }): Promise<{ accessToken, refreshToken }>` — finds-or-creates a `User` (auto-verified, no password), then issues tokens.

- [ ] **Step 1: Write the failing test**

```typescript
// append to auth.service.spec.ts
describe('AuthService.loginWithGoogle', () => {
  it('creates a new verified user on first Google login', async () => {
    usersService.findByEmail.mockResolvedValue(null);
    usersService.create.mockResolvedValue({ _id: '2', email: 'ada@gmail.com', role: 'MEMBER' });

    const result = await service.loginWithGoogle({
      email: 'ada@gmail.com', name: 'Ada', googleId: 'g-123',
    });

    expect(usersService.create).toHaveBeenCalledWith(expect.objectContaining({
      email: 'ada@gmail.com', googleId: 'g-123', isEmailVerified: true,
    }));
    expect(result.accessToken).toBeDefined();
  });

  it('logs in an existing user matched by email', async () => {
    usersService.findByEmail.mockResolvedValue({ _id: '3', email: 'existing@gmail.com', role: 'MEMBER' });

    const result = await service.loginWithGoogle({
      email: 'existing@gmail.com', name: 'Existing', googleId: 'g-456',
    });

    expect(usersService.create).not.toHaveBeenCalled();
    expect(result.accessToken).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: FAIL ("service.loginWithGoogle is not a function")

- [ ] **Step 3: Implement `loginWithGoogle` in `auth.service.ts`**

```typescript
async loginWithGoogle(profile: { email: string; name: string; googleId: string }) {
  let user = await this.usersService.findByEmail(profile.email);
  if (!user) {
    user = await this.usersService.create({
      name: profile.name,
      email: profile.email,
      googleId: profile.googleId,
      isEmailVerified: true,
    } as any);
  }
  return this.issueTokens(user._id.toString(), user.email, user.role);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- src/modules/auth/auth.service.spec.ts`
Expected: PASS

- [ ] **Step 5: Write the Passport Google strategy**

```typescript
// strategies/google.strategy.ts
import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(config: ConfigService) {
    super({
      clientID: config.get<string>('google.clientId'),
      clientSecret: config.get<string>('google.clientSecret'),
      callbackURL: config.get<string>('google.callbackUrl'),
      scope: ['email', 'profile'],
    });
  }

  validate(_accessToken: string, _refreshToken: string, profile: any, done: VerifyCallback) {
    done(null, {
      email: profile.emails[0].value,
      name: profile.displayName,
      googleId: profile.id,
    });
  }
}
```

- [ ] **Step 6: Add controller endpoints**

```typescript
// additions to auth.controller.ts
import { AuthGuard } from '@nestjs/passport';
import { Req } from '@nestjs/common';

@Public()
@Get('google')
@UseGuards(AuthGuard('google'))
googleAuth() {}

@Public()
@Get('google/callback')
@UseGuards(AuthGuard('google'))
googleCallback(@Req() req: any) {
  return this.authService.loginWithGoogle(req.user);
}
```

- [ ] **Step 7: Register `GoogleStrategy` as a provider in `auth.module.ts`**

- [ ] **Step 8: Commit**

```bash
git add src/modules/auth
git commit -m "feat: add Google OAuth login"
```

---

### Task 8: Global JwtAuthGuard + RolesGuard wiring

**Files:**
- Create: `backend/src/common/guards/jwt-auth.guard.ts`
- Create: `backend/src/common/guards/jwt-auth.guard.spec.ts`
- Create: `backend/src/common/guards/roles.guard.ts`
- Create: `backend/src/common/guards/roles.guard.spec.ts`
- Create: `backend/src/modules/auth/strategies/jwt.strategy.ts`
- Modify: `backend/src/app.module.ts` (register both guards globally via `APP_GUARD`, in order: `JwtAuthGuard` then `RolesGuard`)
- Modify: `backend/test/auth.e2e-spec.ts` (add protected-route tests)

**Interfaces:**
- Consumes: `Public` metadata (Task 2), `UsersService.findById` (Task 3).
- Produces: `JwtAuthGuard` (populates `req.user = { userId, email, role }` from a valid access token, or throws `UnauthorizedException`; passes through if `@Public()`), `RolesGuard` (throws `ForbiddenException` if `req.user.role` isn't in the endpoint's `@Roles()` list; passes through if no `@Roles()` set).

- [ ] **Step 1: Write the failing test for `RolesGuard`**

```typescript
// roles.guard.spec.ts
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { Role } from '../enums/role.enum';

describe('RolesGuard', () => {
  const makeContext = (role: Role, requiredRoles: Role[] | undefined) => ({
    switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    getHandler: () => {},
    getClass: () => {},
  } as unknown as ExecutionContext);

  it('allows access when user role is in the required list', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue([Role.ADMIN]) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext(Role.ADMIN, [Role.ADMIN]))).toBe(true);
  });

  it('denies access when user role is not in the required list', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue([Role.ADMIN]) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext(Role.MEMBER, [Role.ADMIN]))).toThrow(ForbiddenException);
  });

  it('allows access when no roles are required', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(undefined) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext(Role.MEMBER, undefined))).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- src/common/guards/roles.guard.spec.ts`
Expected: FAIL with "Cannot find module './roles.guard'"

- [ ] **Step 3: Implement `roles.guard.ts`**

```typescript
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { Role } from '../enums/role.enum';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const { user } = context.switchToHttp().getRequest();
    if (!requiredRoles.includes(user?.role)) {
      throw new ForbiddenException('Insufficient role for this action');
    }
    return true;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- src/common/guards/roles.guard.spec.ts`
Expected: PASS

- [ ] **Step 5: Write the Passport JWT strategy**

```typescript
// src/modules/auth/strategies/jwt.strategy.ts
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../../users/users.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService, private usersService: UsersService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get<string>('jwt.accessSecret'),
    });
  }

  async validate(payload: { sub: string; email: string; role: string }) {
    const user = await this.usersService.findById(payload.sub);
    if (!user) throw new UnauthorizedException();
    return { userId: payload.sub, email: payload.email, role: payload.role };
  }
}
```

Register `JwtStrategy` as a provider in `auth.module.ts`.

- [ ] **Step 6: Write the failing test for `JwtAuthGuard` respecting `@Public()`**

```typescript
// jwt-auth.guard.spec.ts
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  it('bypasses auth for @Public() routes', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(true) } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    const context = { getHandler: () => {}, getClass: () => {} } as unknown as ExecutionContext;
    expect(guard.canActivate(context)).toBe(true);
  });
});
```

- [ ] **Step 7: Run test to verify it fails**

Run: `npm run test -- src/common/guards/jwt-auth.guard.spec.ts`
Expected: FAIL with "Cannot find module './jwt-auth.guard'"

- [ ] **Step 8: Implement `jwt-auth.guard.ts`**

```typescript
import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }
}
```

- [ ] **Step 9: Run test to verify it passes**

Run: `npm run test -- src/common/guards/jwt-auth.guard.spec.ts`
Expected: PASS

- [ ] **Step 10: Register both guards globally in `app.module.ts`**

```typescript
// additions to app.module.ts
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';

// in providers array, alongside AppService:
{ provide: APP_GUARD, useClass: JwtAuthGuard },
{ provide: APP_GUARD, useClass: RolesGuard },
```

- [ ] **Step 11: Add e2e coverage: unauthenticated request to a protected route returns 401**

```typescript
// append to test/auth.e2e-spec.ts
it('rejects unauthenticated access to a protected route', async () => {
  await request(app.getHttpServer()).get('/auth/sessions').expect(401);
});

it('allows access to a protected route with a valid access token', async () => {
  const loginRes = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email: 'ada@bethy.app', password: 'password123' });

  await request(app.getHttpServer())
    .get('/auth/sessions')
    .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
    .expect(200);
});
```

- [ ] **Step 12: Run full e2e suite to verify it passes**

Run: `npm run test:e2e -- test/auth.e2e-spec.ts`
Expected: PASS

- [ ] **Step 13: Commit**

```bash
git add src/common/guards src/modules/auth/strategies src/app.module.ts test/auth.e2e-spec.ts
git commit -m "feat: wire global JwtAuthGuard and RolesGuard"
```

---

### Task 9: UploadModule — Cloudinary integration

**Files:**
- Create: `backend/src/modules/upload/upload.service.ts`
- Create: `backend/src/modules/upload/upload.service.spec.ts`
- Create: `backend/src/modules/upload/upload.controller.ts`
- Create: `backend/src/modules/upload/upload.module.ts`
- Create: `backend/src/modules/upload/dto/upload-response.dto.ts`
- Create: `backend/test/upload.e2e-spec.ts`

**Interfaces:**
- Produces: `UploadService.uploadFile(buffer: Buffer, folder: string): Promise<{ url: string; publicId: string }>`, `UploadService.deleteFile(publicId: string): Promise<void>`. `POST /uploads` (multipart, `@UseInterceptors(FileInterceptor('file'))`, protected, returns `UploadResponseDto`). Consumed by: Settings/Workspace (Task, Phase 1 Task 10), Maintenance (Phase 2), Inbox (Phase 5).

- [ ] **Step 1: Write `upload-response.dto.ts`**

```typescript
export class UploadResponseDto {
  url: string;
  publicId: string;
}
```

- [ ] **Step 2: Write the failing test for `UploadService.uploadFile`**

```typescript
// upload.service.spec.ts
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { UploadService } from './upload.service';

jest.mock('cloudinary', () => ({
  v2: {
    config: jest.fn(),
    uploader: { upload_stream: jest.fn() },
  },
}));

describe('UploadService', () => {
  let service: UploadService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [UploadService, { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('x') } }],
    }).compile();
    service = module.get(UploadService);
  });

  it('resolves with the secure URL and public ID on success', async () => {
    (cloudinary.uploader.upload_stream as jest.Mock).mockImplementation((_opts, callback) => {
      callback(null, { secure_url: 'https://res.cloudinary.com/x/image/upload/y.jpg', public_id: 'bethy/y' });
      return { end: jest.fn() };
    });

    const result = await service.uploadFile(Buffer.from('fake'), 'avatars');

    expect(result).toEqual({ url: 'https://res.cloudinary.com/x/image/upload/y.jpg', publicId: 'bethy/y' });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/upload/upload.service.spec.ts`
Expected: FAIL with "Cannot find module './upload.service'"

- [ ] **Step 4: Implement `upload.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';

@Injectable()
export class UploadService {
  constructor(private config: ConfigService) {
    cloudinary.config({
      cloud_name: this.config.get<string>('cloudinary.cloudName'),
      api_key: this.config.get<string>('cloudinary.apiKey'),
      api_secret: this.config.get<string>('cloudinary.apiSecret'),
    });
  }

  uploadFile(buffer: Buffer, folder: string): Promise<{ url: string; publicId: string }> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: `bethy/${folder}` },
        (error, result?: UploadApiResponse) => {
          if (error || !result) return reject(error);
          resolve({ url: result.secure_url, publicId: result.public_id });
        },
      );
      stream.end(buffer);
    });
  }

  deleteFile(publicId: string): Promise<void> {
    return cloudinary.uploader.destroy(publicId).then(() => undefined);
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/upload/upload.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Write `upload.controller.ts` and `upload.module.ts`**

```typescript
// upload.controller.ts
import { Controller, Post, UploadedFile, UseInterceptors, Query, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { UploadService } from './upload.service';

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadController {
  constructor(private uploadService: UploadService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  async upload(@UploadedFile() file: Express.Multer.File, @Query('folder') folder = 'misc') {
    if (!file) throw new BadRequestException('No file provided');
    return this.uploadService.uploadFile(file.buffer, folder);
  }
}
```

```typescript
// upload.module.ts
import { Module } from '@nestjs/common';
import { UploadService } from './upload.service';
import { UploadController } from './upload.controller';

@Module({
  providers: [UploadService],
  controllers: [UploadController],
  exports: [UploadService],
})
export class UploadModule {}
```

Register `UploadModule` in `app.module.ts` imports.

- [ ] **Step 7: Write e2e test asserting an unauthenticated upload is rejected (401) — full upload-success path is covered indirectly by Settings/Maintenance e2e tests in later phases, which mock `UploadService`**

```typescript
// test/upload.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';

describe('Upload (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('rejects an unauthenticated upload', async () => {
    await request(app.getHttpServer()).post('/uploads').attach('file', Buffer.from('x'), 'x.png').expect(401);
  });
});
```

- [ ] **Step 8: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/upload.e2e-spec.ts`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/modules/upload src/app.module.ts test/upload.e2e-spec.ts
git commit -m "feat: add Cloudinary-backed UploadModule"
```

---

### Task 10: Workspace module (single-doc settings) + profile self-service endpoints

**Files:**
- Create: `backend/src/modules/workspace/schemas/workspace.schema.ts`
- Create: `backend/src/modules/workspace/dto/update-workspace.dto.ts`
- Create: `backend/src/modules/workspace/workspace.service.ts`
- Create: `backend/src/modules/workspace/workspace.service.spec.ts`
- Create: `backend/src/modules/workspace/workspace.controller.ts`
- Create: `backend/src/modules/workspace/workspace.module.ts`
- Modify: `backend/src/modules/users/users.service.ts` (no change needed — already has `update`)
- Create: `backend/src/modules/users/users.controller.ts` (self-profile endpoints)
- Modify: `backend/src/modules/users/users.module.ts` (register controller)
- Create: `backend/test/workspace.e2e-spec.ts`

**Interfaces:**
- Consumes: `UploadService.uploadFile` (Task 9), `UsersService.update`/`findById` (Task 3).
- Produces: `WorkspaceService.get(): Promise<WorkspaceDocument>` (find-or-create the single doc), `update(dto): Promise<WorkspaceDocument>`. Endpoints: `GET /workspace`, `PATCH /workspace` (`@Roles(Role.OWNER, Role.ADMIN)`), `POST /workspace/logo` (multipart, `@Roles(Role.OWNER, Role.ADMIN)`), `GET /users/me`, `PATCH /users/me`, `POST /users/me/avatar` (multipart).

- [ ] **Step 1: Write `workspace.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type WorkspaceDocument = Workspace & Document;

@Schema({ timestamps: true })
export class Workspace {
  @Prop({ default: 'Bethy AI' }) name: string;
  @Prop({ default: 'bethy' }) slug: string;
  @Prop() logoUrl?: string;
  @Prop({ default: true }) allowInvites: boolean;
  @Prop({ default: false }) publicProjects: boolean;
}

export const WorkspaceSchema = SchemaFactory.createForClass(Workspace);
```

- [ ] **Step 2: Write `update-workspace.dto.ts`**

```typescript
import { IsBoolean, IsOptional, IsString } from 'class-validator';
export class UpdateWorkspaceDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() slug?: string;
  @IsOptional() @IsBoolean() allowInvites?: boolean;
  @IsOptional() @IsBoolean() publicProjects?: boolean;
}
```

- [ ] **Step 3: Write the failing test for `WorkspaceService.get` (find-or-create)**

```typescript
// workspace.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { WorkspaceService } from './workspace.service';
import { Workspace } from './schemas/workspace.schema';

describe('WorkspaceService', () => {
  let service: WorkspaceService;
  const mockModel = { findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [WorkspaceService, { provide: getModelToken(Workspace.name), useValue: mockModel }],
    }).compile();
    service = module.get(WorkspaceService);
    jest.clearAllMocks();
  });

  it('creates the singleton workspace doc if none exists', async () => {
    mockModel.findOne.mockResolvedValue(null);
    mockModel.create.mockResolvedValue({ name: 'Bethy AI', slug: 'bethy' });

    const result = await service.get();

    expect(mockModel.create).toHaveBeenCalled();
    expect(result.name).toBe('Bethy AI');
  });

  it('returns the existing workspace doc if present', async () => {
    mockModel.findOne.mockResolvedValue({ name: 'Existing Co' });
    const result = await service.get();
    expect(mockModel.create).not.toHaveBeenCalled();
    expect(result.name).toBe('Existing Co');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/workspace/workspace.service.spec.ts`
Expected: FAIL with "Cannot find module './workspace.service'"

- [ ] **Step 5: Implement `workspace.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Workspace, WorkspaceDocument } from './schemas/workspace.schema';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';

@Injectable()
export class WorkspaceService {
  constructor(@InjectModel(Workspace.name) private workspaceModel: Model<WorkspaceDocument>) {}

  async get(): Promise<WorkspaceDocument> {
    const existing = await this.workspaceModel.findOne();
    if (existing) return existing;
    return this.workspaceModel.create({});
  }

  async update(dto: UpdateWorkspaceDto): Promise<WorkspaceDocument> {
    const workspace = await this.get();
    Object.assign(workspace, dto);
    return workspace.save();
  }

  async updateLogo(logoUrl: string): Promise<WorkspaceDocument> {
    const workspace = await this.get();
    workspace.logoUrl = logoUrl;
    return workspace.save();
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/workspace/workspace.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `workspace.controller.ts`**

```typescript
import { Body, Controller, Get, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { WorkspaceService } from './workspace.service';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { UploadService } from '../upload/upload.service';

@ApiTags('workspace')
@ApiBearerAuth()
@Controller('workspace')
export class WorkspaceController {
  constructor(private workspaceService: WorkspaceService, private uploadService: UploadService) {}

  @Get()
  get() {
    return this.workspaceService.get();
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @Patch()
  update(@Body() dto: UpdateWorkspaceDto) {
    return this.workspaceService.update(dto);
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @Post('logo')
  @UseInterceptors(FileInterceptor('file'))
  async uploadLogo(@UploadedFile() file: Express.Multer.File) {
    const { url } = await this.uploadService.uploadFile(file.buffer, 'workspace-logos');
    return this.workspaceService.updateLogo(url);
  }
}
```

- [ ] **Step 8: Write `workspace.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Workspace, WorkspaceSchema } from './schemas/workspace.schema';
import { WorkspaceService } from './workspace.service';
import { WorkspaceController } from './workspace.controller';
import { UploadModule } from '../upload/upload.module';

@Module({
  imports: [MongooseModule.forFeature([{ name: Workspace.name, schema: WorkspaceSchema }]), UploadModule],
  providers: [WorkspaceService],
  controllers: [WorkspaceController],
})
export class WorkspaceModule {}
```

Register `WorkspaceModule` in `app.module.ts`.

- [ ] **Step 9: Write `users.controller.ts` (self-profile endpoints)**

```typescript
import { Body, Controller, Get, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { UploadService } from '../upload/upload.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private usersService: UsersService, private uploadService: UploadService) {}

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.findById(user.userId);
  }

  @Patch('me')
  updateMe(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateUserDto) {
    return this.usersService.update(user.userId, dto);
  }

  @Post('me/avatar')
  @UseInterceptors(FileInterceptor('file'))
  async uploadAvatar(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file: Express.Multer.File) {
    const { url } = await this.uploadService.uploadFile(file.buffer, 'avatars');
    return this.usersService.update(user.userId, { avatarUrl: url } as any);
  }
}
```

Update `users.module.ts` to add `controllers: [UsersController]` and import `UploadModule`.

- [ ] **Step 10: Write e2e coverage for `GET /workspace` (public read) and `PATCH /workspace` RBAC (Member denied, Admin allowed)**

```typescript
// test/workspace.e2e-spec.ts — same MongoMemoryServer bootstrap pattern as test/auth.e2e-spec.ts
it('returns the singleton workspace on first read', async () => {
  const res = await request(app.getHttpServer())
    .get('/workspace')
    .set('Authorization', `Bearer ${memberAccessToken}`)
    .expect(200);
  expect(res.body.name).toBe('Bethy AI');
});

it('denies PATCH /workspace for a Member role', async () => {
  await request(app.getHttpServer())
    .patch('/workspace')
    .set('Authorization', `Bearer ${memberAccessToken}`)
    .send({ name: 'New Name' })
    .expect(403);
});

it('allows PATCH /workspace for an Admin role', async () => {
  await request(app.getHttpServer())
    .patch('/workspace')
    .set('Authorization', `Bearer ${adminAccessToken}`)
    .send({ name: 'New Name' })
    .expect(200);
});
```

(Setting up `memberAccessToken`/`adminAccessToken` requires registering two users and manually promoting one's `role` to `ADMIN` directly via the injected `UsersService` in `beforeAll` — follow the same pattern used in `test/auth.e2e-spec.ts`.)

- [ ] **Step 11: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/workspace.e2e-spec.ts`
Expected: PASS

- [ ] **Step 12: Commit**

```bash
git add src/modules/workspace src/modules/users/users.controller.ts src/modules/users/users.module.ts src/app.module.ts test/workspace.e2e-spec.ts
git commit -m "feat: add Workspace module and self-service user profile endpoints"
```


---

# Phase 2A: Properties & Tenants

Builds `PropertiesModule` and `TenantsModule` on top of the Phase 1 foundation (`Role` enum, `JwtAuthGuard`/`RolesGuard`/`@Roles()`/`@Public()`/`@CurrentUser()`, `HttpExceptionFilter`, `UsersService`), per `context.md` §4.2. Same TDD step structure as Phase 1: failing test → run → implement → run → commit.

**Design notes (decided up front, applies to every task below):**

- **Relationship endpoint:** tenants-for-a-property is exposed as `GET /properties/:id/tenants` on `PropertiesController` (not `GET /tenants?propertyId=`). Rationale: it reads as "the tenants that belong to this property," matches the nested-resource shape the frontend's property detail page needs, and keeps `TenantsController`'s own `GET /tenants` reserved for the flat search-all-tenants use case (`?search=` by name/email only — no `propertyId` filter is added there, to avoid two endpoints doing the same job).
- **Cross-module data access without circular imports:** `PropertiesService` needs to query tenants (delete-guard, relationship listing) and `TenantsService` needs to query properties (validate `propertyId`/`unitId` on create/update). Importing `TenantsModule` into `PropertiesModule` and vice versa would create a circular module graph. Instead, each module registers **both** schemas via its own `MongooseModule.forFeature([...])` and injects the Mongoose `Model` directly — no service-to-service dependency crosses the module boundary, only shared schema definitions (imported as plain TS classes, not providers). Both modules end up with their own DI-scoped `Model<PropertyDocument>`/`Model<TenantDocument>` pointing at the same two MongoDB collections.
- **`unitId` fix:** per `context.md` §4.2, `Tenant.unitId` is a real `Types.ObjectId` matching the unit **subdocument's own `_id`** inside `Property.units[]` (Mongoose auto-assigns each subdocument an `_id`). `TenantsService` resolves it via `property.units.id(unitId)` — the old frontend's string-label matching is gone entirely.
- **Delete guard:** deleting a `Property` that still has `Tenant` documents referencing it (`tenantModel.countDocuments({ propertyId })`) throws `PropertyHasTenantsException` (409), rather than cascading. No cascading delete is implemented, per `context.md` (not mandated).

---

### Task 2A.1: Property schema, DTOs, PropertiesService

**Files:**
- Create: `backend/src/modules/properties/schemas/property.schema.ts`
- Create: `backend/src/modules/properties/dto/unit.dto.ts`
- Create: `backend/src/modules/properties/dto/create-property.dto.ts`
- Create: `backend/src/modules/properties/dto/update-property.dto.ts`
- Create: `backend/src/modules/properties/properties.service.ts`
- Create: `backend/src/modules/properties/properties.module.ts`
- Modify: `backend/src/app.module.ts` (register `PropertiesModule`)
- Test: `backend/src/modules/properties/properties.service.spec.ts`

**Interfaces:**
- Produces: `Property`/`Unit` schema classes + `PropertyDocument`/`UnitDocument` types, exported enums-as-arrays (`PROPERTY_STATUSES`, `HOUSE_TYPES`, `PROPERTY_TYPES`, `OCCUPANCY_TYPES`, `FURNISHED_STATUSES`, `UNIT_STATUSES`) with matching TS union types. `CreatePropertyDto`, `UpdatePropertyDto`, `UnitDto`. `PropertiesService.findAll(search?: string): Promise<PropertyDocument[]>`, `findById(id: string): Promise<PropertyDocument>` (throws `NotFoundException`), `create(dto: CreatePropertyDto): Promise<PropertyDocument>`, `update(id: string, dto: UpdatePropertyDto): Promise<PropertyDocument>`, `remove(id: string): Promise<void>` (basic delete here — Task 2A.5 adds the tenant-linked guard).
- Consumed by: `PropertiesController` (Task 2A.2), `TenantsService` (Task 2A.3, via direct `Property` model injection), Task 2A.5's relationship/delete-guard extension.

- [ ] **Step 1: Write `property.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type PropertyStatus = 'Occupied' | 'Leasing' | 'Vacant';
export const PROPERTY_STATUSES: PropertyStatus[] = ['Occupied', 'Leasing', 'Vacant'];

export type HouseType =
  | 'Detached' | 'Semi-detached' | 'Terraced' | 'Flat' | 'Bungalow' | 'Studio' | 'Commercial';
export const HOUSE_TYPES: HouseType[] = [
  'Detached', 'Semi-detached', 'Terraced', 'Flat', 'Bungalow', 'Studio', 'Commercial',
];

export type PropertyType = 'Residential' | 'Commercial' | 'Mixed use' | 'Student accommodation' | 'Short let';
export const PROPERTY_TYPES: PropertyType[] = [
  'Residential', 'Commercial', 'Mixed use', 'Student accommodation', 'Short let',
];

export type OccupancyType =
  | 'Single occupant' | 'Family let' | 'House share' | 'HMO' | 'Multi-unit' | 'Vacant';
export const OCCUPANCY_TYPES: OccupancyType[] = [
  'Single occupant', 'Family let', 'House share', 'HMO', 'Multi-unit', 'Vacant',
];

export type FurnishedStatus = 'Furnished' | 'Part-furnished' | 'Unfurnished';
export const FURNISHED_STATUSES: FurnishedStatus[] = ['Furnished', 'Part-furnished', 'Unfurnished'];

export type UnitStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'MAINTENANCE';
export const UNIT_STATUSES: UnitStatus[] = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'MAINTENANCE'];

export type UnitDocument = Unit & Document;

@Schema({ _id: true })
export class Unit {
  @Prop({ required: true })
  label: string;

  @Prop({ required: true, min: 0 })
  rentAmount: number;

  @Prop({ type: String, enum: UNIT_STATUSES, default: 'AVAILABLE' })
  status: UnitStatus;
}

export const UnitSchema = SchemaFactory.createForClass(Unit);

export type PropertyDocument = Property & Document;

@Schema({ timestamps: true })
export class Property {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  address: string;

  @Prop({ required: true })
  city: string;

  @Prop({ type: String, enum: PROPERTY_STATUSES, required: true })
  status: PropertyStatus;

  @Prop({ type: String, enum: HOUSE_TYPES, required: true })
  houseType: HouseType;

  @Prop({ type: String, enum: PROPERTY_TYPES, required: true })
  propertyType: PropertyType;

  @Prop({ type: String, enum: OCCUPANCY_TYPES, required: true })
  occupancyType: OccupancyType;

  @Prop() bedrooms?: number;
  @Prop() bathrooms?: number;

  @Prop({ type: String, enum: FURNISHED_STATUSES })
  furnished?: FurnishedStatus;

  @Prop() parking?: string;
  @Prop() petsPolicy?: string;
  @Prop() rentAmount?: number;
  @Prop() depositAmount?: number;
  @Prop() availableFrom?: Date;

  @Prop({ type: [String], default: [] })
  amenities: string[];

  @Prop() notes?: string;
  @Prop() enquiryNotes?: string;
  @Prop() accessNotes?: string;

  @Prop({ type: [UnitSchema], default: [] })
  units: Types.DocumentArray<UnitDocument>;
}

export const PropertySchema = SchemaFactory.createForClass(Property);
```

- [ ] **Step 2: Write `unit.dto.ts`, `create-property.dto.ts`, `update-property.dto.ts`**

```typescript
// dto/unit.dto.ts
import { IsIn, IsNumber, IsString, Min } from 'class-validator';
import { UNIT_STATUSES, UnitStatus } from '../schemas/property.schema';

export class UnitDto {
  @IsString() label: string;
  @IsNumber() @Min(0) rentAmount: number;
  @IsIn(UNIT_STATUSES) status: UnitStatus;
}
```

```typescript
// dto/create-property.dto.ts
import { Type } from 'class-transformer';
import {
  IsArray, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Min, ValidateNested,
} from 'class-validator';
import {
  FURNISHED_STATUSES, FurnishedStatus, HOUSE_TYPES, HouseType, OCCUPANCY_TYPES, OccupancyType,
  PROPERTY_STATUSES, PROPERTY_TYPES, PropertyStatus, PropertyType,
} from '../schemas/property.schema';
import { UnitDto } from './unit.dto';

export class CreatePropertyDto {
  @IsString() name: string;
  @IsString() address: string;
  @IsString() city: string;
  @IsIn(PROPERTY_STATUSES) status: PropertyStatus;
  @IsIn(HOUSE_TYPES) houseType: HouseType;
  @IsIn(PROPERTY_TYPES) propertyType: PropertyType;
  @IsIn(OCCUPANCY_TYPES) occupancyType: OccupancyType;

  @IsOptional() @IsInt() @Min(0) bedrooms?: number;
  @IsOptional() @IsInt() @Min(0) bathrooms?: number;
  @IsOptional() @IsIn(FURNISHED_STATUSES) furnished?: FurnishedStatus;
  @IsOptional() @IsString() parking?: string;
  @IsOptional() @IsString() petsPolicy?: string;
  @IsOptional() @IsNumber() @Min(0) rentAmount?: number;
  @IsOptional() @IsNumber() @Min(0) depositAmount?: number;
  @IsOptional() @IsDateString() availableFrom?: string;

  @IsOptional() @IsArray() @IsString({ each: true })
  amenities?: string[];

  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() enquiryNotes?: string;
  @IsOptional() @IsString() accessNotes?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UnitDto)
  units?: UnitDto[];
}
```

```typescript
// dto/update-property.dto.ts
import { PartialType } from '@nestjs/mapped-types';
import { CreatePropertyDto } from './create-property.dto';

export class UpdatePropertyDto extends PartialType(CreatePropertyDto) {}
```

- [ ] **Step 3: Write the failing test for `PropertiesService`**

```typescript
// properties.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { PropertiesService } from './properties.service';
import { Property } from './schemas/property.schema';

describe('PropertiesService', () => {
  let service: PropertiesService;
  const mockPropertyModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: getModelToken(Property.name), useValue: mockPropertyModel },
      ],
    }).compile();
    service = module.get(PropertiesService);
    jest.clearAllMocks();
  });

  it('creates a property with the given fields', async () => {
    mockPropertyModel.create.mockResolvedValue({ _id: 'p1', name: '221B Baker Street' });

    const result = await service.create({
      name: '221B Baker Street', address: 'Baker Street', city: 'London',
      status: 'Vacant', houseType: 'Flat', propertyType: 'Residential', occupancyType: 'Vacant',
    } as any);

    expect(mockPropertyModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: '221B Baker Street' }),
    );
    expect(result.name).toBe('221B Baker Street');
  });

  it('searches by name or address when a search term is given', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ exec });
    mockPropertyModel.find.mockReturnValue({ sort });

    await service.findAll('baker');

    expect(mockPropertyModel.find).toHaveBeenCalledWith({
      $or: [{ name: expect.any(RegExp) }, { address: expect.any(RegExp) }],
    });
  });

  it('throws NotFoundException when a property id does not exist', async () => {
    mockPropertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

    await expect(service.findById('missing-id')).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/properties/properties.service.spec.ts`
Expected: FAIL with "Cannot find module './properties.service'"

- [ ] **Step 5: Implement `properties.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Property, PropertyDocument } from './schemas/property.schema';
import { CreatePropertyDto } from './dto/create-property.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';

@Injectable()
export class PropertiesService {
  constructor(@InjectModel(Property.name) private propertyModel: Model<PropertyDocument>) {}

  findAll(search?: string): Promise<PropertyDocument[]> {
    const filter = search
      ? { $or: [{ name: new RegExp(search, 'i') }, { address: new RegExp(search, 'i') }] }
      : {};
    return this.propertyModel.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findById(id: string): Promise<PropertyDocument> {
    const property = await this.propertyModel.findById(id).exec();
    if (!property) throw new NotFoundException(`Property ${id} not found`);
    return property;
  }

  create(dto: CreatePropertyDto): Promise<PropertyDocument> {
    return this.propertyModel.create(dto);
  }

  async update(id: string, dto: UpdatePropertyDto): Promise<PropertyDocument> {
    const updated = await this.propertyModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!updated) throw new NotFoundException(`Property ${id} not found`);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.propertyModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException(`Property ${id} not found`);
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/properties/properties.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `properties.module.ts` and register it in `app.module.ts`**

```typescript
// properties.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Property, PropertySchema } from './schemas/property.schema';
import { PropertiesService } from './properties.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: Property.name, schema: PropertySchema }])],
  providers: [PropertiesService],
  exports: [PropertiesService],
})
export class PropertiesModule {}
```

Add `PropertiesModule` to the `imports` array in `app.module.ts` (no controller yet — added in Task 2A.2).

- [ ] **Step 8: Commit**

```bash
git add src/modules/properties src/app.module.ts
git commit -m "feat: add Property schema, DTOs, and PropertiesService"
```

---

### Task 2A.2: Properties controller, RBAC, e2e

**Files:**
- Create: `backend/src/modules/properties/properties.controller.ts`
- Modify: `backend/src/modules/properties/properties.module.ts` (register controller)
- Test: `backend/test/properties.e2e-spec.ts`

**Interfaces:**
- Consumes: `PropertiesService` (Task 2A.1), global `JwtAuthGuard`/`RolesGuard`, `@Roles()` (Phase 1 Task 2/8), `UsersService` (Phase 1 Task 3, used only in the e2e test to promote a role).
- Produces: `GET /properties?search=` (any authenticated role), `GET /properties/:id` (any authenticated role), `POST /properties` (`@Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)`), `PATCH /properties/:id` (same roles), `DELETE /properties/:id` (same roles).

- [ ] **Step 1: Write `properties.controller.ts`**

```typescript
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { PropertiesService } from './properties.service';
import { CreatePropertyDto } from './dto/create-property.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';

@ApiTags('properties')
@ApiBearerAuth()
@Controller('properties')
export class PropertiesController {
  constructor(private propertiesService: PropertiesService) {}

  @Get()
  findAll(@Query('search') search?: string) {
    return this.propertiesService.findAll(search);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.propertiesService.findById(id);
  }

  @Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)
  @Post()
  create(@Body() dto: CreatePropertyDto) {
    return this.propertiesService.create(dto);
  }

  @Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdatePropertyDto) {
    return this.propertiesService.update(id, dto);
  }

  @Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.propertiesService.remove(id);
  }
}
```

- [ ] **Step 2: Register the controller in `properties.module.ts`**

```typescript
// properties.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Property, PropertySchema } from './schemas/property.schema';
import { PropertiesService } from './properties.service';
import { PropertiesController } from './properties.controller';

@Module({
  imports: [MongooseModule.forFeature([{ name: Property.name, schema: PropertySchema }])],
  controllers: [PropertiesController],
  providers: [PropertiesService],
  exports: [PropertiesService],
})
export class PropertiesModule {}
```

- [ ] **Step 3: Write the e2e test — RBAC denial, CRUD happy path, search**

```typescript
// test/properties.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';

describe('Properties (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let memberAccessToken: string;
  let managerAccessToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    const usersService = app.get(UsersService);

    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Mia Member', email: 'mia@bethy.app', password: 'password123' });
    const memberUser = await usersService.findByEmail('mia@bethy.app');
    await usersService.update(memberUser!._id.toString(), { isEmailVerified: true } as any);
    memberAccessToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'mia@bethy.app', password: 'password123' })).body.accessToken;

    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Max Manager', email: 'max@bethy.app', password: 'password123' });
    const managerUser = await usersService.findByEmail('max@bethy.app');
    await usersService.update(managerUser!._id.toString(), { isEmailVerified: true, role: 'MANAGER' } as any);
    managerAccessToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'max@bethy.app', password: 'password123' })).body.accessToken;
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
        name: '221B Baker Street', address: 'Baker Street', city: 'London',
        status: 'Vacant', houseType: 'Flat', propertyType: 'Residential', occupancyType: 'Vacant',
      })
      .expect(403);
  });

  it('allows a Manager to create, read, update, and delete a property', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: '221B Baker Street', address: 'Baker Street', city: 'London',
        status: 'Vacant', houseType: 'Flat', propertyType: 'Residential', occupancyType: 'Vacant',
        units: [{ label: 'Unit A', rentAmount: 1200, status: 'AVAILABLE' }],
      })
      .expect(201);

    const propertyId = createRes.body._id;
    expect(createRes.body.units).toHaveLength(1);

    await request(app.getHttpServer())
      .get(`/properties/${propertyId}`)
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/properties/${propertyId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({ status: 'Occupied' })
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('Occupied'));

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
        name: 'Rose Cottage', address: 'Rose Lane', city: 'Bath',
        status: 'Vacant', houseType: 'Bungalow', propertyType: 'Residential', occupancyType: 'Vacant',
      })
      .expect(201);

    const res = await request(app.getHttpServer())
      .get('/properties?search=Rose')
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);

    expect(res.body.some((p: any) => p.name === 'Rose Cottage')).toBe(true);
  });
});
```

- [ ] **Step 4: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/properties.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/properties test/properties.e2e-spec.ts
git commit -m "feat: add Properties controller with RBAC-gated mutations"
```

---

### Task 2A.3: Tenant schema, DTOs, TenantsService

**Files:**
- Create: `backend/src/modules/tenants/schemas/tenant.schema.ts`
- Create: `backend/src/modules/tenants/dto/create-tenant.dto.ts`
- Create: `backend/src/modules/tenants/dto/update-tenant.dto.ts`
- Create: `backend/src/modules/tenants/tenants.service.ts`
- Create: `backend/src/modules/tenants/tenants.module.ts`
- Modify: `backend/src/app.module.ts` (register `TenantsModule`)
- Test: `backend/src/modules/tenants/tenants.service.spec.ts`

**Interfaces:**
- Consumes: `Property`/`Unit` schema classes (Task 2A.1) — injected directly as a Mongoose `Model<PropertyDocument>` inside `TenantsModule` (see Design notes above; no dependency on `PropertiesModule`/`PropertiesService`).
- Produces: `Tenant` schema class + `TenantDocument` type, `TENANT_STATUSES`/`TenantStatus`, `RENT_BILLING_PERIODS`/`RentBillingPeriod`. `CreateTenantDto`, `UpdateTenantDto`. `TenantsService.findAll(search?: string): Promise<TenantDocument[]>`, `findById(id: string): Promise<TenantDocument>` (propertyId populated), `create(dto: CreateTenantDto): Promise<TenantDocument>` (validates the referenced property and unit subdocument exist), `update(id: string, dto: UpdateTenantDto): Promise<TenantDocument>`, `remove(id: string): Promise<void>`.
- Consumed by: `TenantsController` (Task 2A.4), `PropertiesModule` (Task 2A.5, via direct `Tenant` model injection).

- [ ] **Step 1: Write `tenant.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type TenantStatus = 'Current' | 'Pending' | 'At risk';
export const TENANT_STATUSES: TenantStatus[] = ['Current', 'Pending', 'At risk'];

export type RentBillingPeriod = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export const RENT_BILLING_PERIODS: RentBillingPeriod[] = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'];

export type TenantDocument = Tenant & Document;

@Schema({ timestamps: true })
export class Tenant {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true })
  phone: string;

  @Prop({ type: Types.ObjectId, ref: 'Property', required: true })
  propertyId: Types.ObjectId;

  // References the _id of a subdocument inside Property.units[] — a real ObjectId
  // reference, fixing the old frontend's string-label matching (context.md §4.2).
  @Prop({ type: Types.ObjectId, required: true })
  unitId: Types.ObjectId;

  @Prop({ type: String, enum: TENANT_STATUSES, required: true })
  status: TenantStatus;

  @Prop({ required: true, min: 0 })
  rentAmount: number;

  @Prop({ type: String, enum: RENT_BILLING_PERIODS, required: true })
  rentBillingPeriod: RentBillingPeriod;

  @Prop({ required: true, min: 1, max: 31 })
  rentDueDay: number;
}

export const TenantSchema = SchemaFactory.createForClass(Tenant);
```

- [ ] **Step 2: Write `create-tenant.dto.ts` and `update-tenant.dto.ts`**

```typescript
// dto/create-tenant.dto.ts
import { IsEmail, IsIn, IsInt, IsMongoId, IsNumber, IsString, Max, Min } from 'class-validator';
import {
  RENT_BILLING_PERIODS, RentBillingPeriod, TENANT_STATUSES, TenantStatus,
} from '../schemas/tenant.schema';

export class CreateTenantDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsString() phone: string;
  @IsMongoId() propertyId: string;
  @IsMongoId() unitId: string;
  @IsIn(TENANT_STATUSES) status: TenantStatus;
  @IsNumber() @Min(0) rentAmount: number;
  @IsIn(RENT_BILLING_PERIODS) rentBillingPeriod: RentBillingPeriod;
  @IsInt() @Min(1) @Max(31) rentDueDay: number;
}
```

```typescript
// dto/update-tenant.dto.ts
import { PartialType } from '@nestjs/mapped-types';
import { CreateTenantDto } from './create-tenant.dto';

export class UpdateTenantDto extends PartialType(CreateTenantDto) {}
```

- [ ] **Step 3: Write the failing test for `TenantsService`**

```typescript
// tenants.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { TenantsService } from './tenants.service';
import { Tenant } from './schemas/tenant.schema';
import { Property } from '../properties/schemas/property.schema';

describe('TenantsService', () => {
  let service: TenantsService;
  const mockTenantModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };
  const mockPropertyModel = { findById: jest.fn() };
  const unitId = new Types.ObjectId();

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TenantsService,
        { provide: getModelToken(Tenant.name), useValue: mockTenantModel },
        { provide: getModelToken(Property.name), useValue: mockPropertyModel },
      ],
    }).compile();
    service = module.get(TenantsService);
    jest.clearAllMocks();
  });

  const baseDto = {
    name: 'John Watson', email: 'john@bethy.app', phone: '0700000000',
    propertyId: 'prop1', unitId: unitId.toString(), status: 'Current',
    rentAmount: 1200, rentBillingPeriod: 'MONTHLY', rentDueDay: 1,
  };

  it('creates a tenant when the referenced property and unit exist', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 'prop1',
        units: { id: (id: string) => (id === unitId.toString() ? { _id: unitId } : null) },
      }),
    });
    mockTenantModel.create.mockResolvedValue({ _id: 't1', name: 'John Watson' });

    const result = await service.create(baseDto as any);

    expect(mockTenantModel.create).toHaveBeenCalledWith(baseDto);
    expect(result.name).toBe('John Watson');
  });

  it('throws NotFoundException when the referenced property does not exist', async () => {
    mockPropertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

    await expect(service.create({ ...baseDto, propertyId: 'missing-prop' } as any))
      .rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when the referenced unit does not exist on the property', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'prop1', units: { id: () => null } }),
    });

    await expect(service.create(baseDto as any)).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/tenants/tenants.service.spec.ts`
Expected: FAIL with "Cannot find module './tenants.service'"

- [ ] **Step 5: Implement `tenants.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from './schemas/tenant.schema';
import { Property, PropertyDocument } from '../properties/schemas/property.schema';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

@Injectable()
export class TenantsService {
  constructor(
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
  ) {}

  findAll(search?: string): Promise<TenantDocument[]> {
    const filter = search
      ? { $or: [{ name: new RegExp(search, 'i') }, { email: new RegExp(search, 'i') }] }
      : {};
    return this.tenantModel.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findById(id: string): Promise<TenantDocument> {
    const tenant = await this.tenantModel.findById(id).populate('propertyId').exec();
    if (!tenant) throw new NotFoundException(`Tenant ${id} not found`);
    return tenant;
  }

  private async assertPropertyAndUnitExist(propertyId: string, unitId: string): Promise<void> {
    const property = await this.propertyModel.findById(propertyId).exec();
    if (!property) throw new NotFoundException(`Property ${propertyId} not found`);
    if (!property.units.id(unitId)) {
      throw new NotFoundException(`Unit ${unitId} not found on property ${propertyId}`);
    }
  }

  async create(dto: CreateTenantDto): Promise<TenantDocument> {
    await this.assertPropertyAndUnitExist(dto.propertyId, dto.unitId);
    return this.tenantModel.create(dto);
  }

  async update(id: string, dto: UpdateTenantDto): Promise<TenantDocument> {
    if (dto.propertyId || dto.unitId) {
      const current = await this.findById(id);
      const propertyId = dto.propertyId ?? current.propertyId.toString();
      const unitId = dto.unitId ?? current.unitId.toString();
      await this.assertPropertyAndUnitExist(propertyId, unitId);
    }
    const updated = await this.tenantModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!updated) throw new NotFoundException(`Tenant ${id} not found`);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.tenantModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException(`Tenant ${id} not found`);
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/tenants/tenants.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `tenants.module.ts` and register it in `app.module.ts`**

```typescript
// tenants.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Tenant, TenantSchema } from './schemas/tenant.schema';
import { Property, PropertySchema } from '../properties/schemas/property.schema';
import { TenantsService } from './tenants.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: Property.name, schema: PropertySchema },
    ]),
  ],
  providers: [TenantsService],
  exports: [TenantsService],
})
export class TenantsModule {}
```

Add `TenantsModule` to the `imports` array in `app.module.ts` (no controller yet — added in Task 2A.4).

- [ ] **Step 8: Commit**

```bash
git add src/modules/tenants src/app.module.ts
git commit -m "feat: add Tenant schema, DTOs, and TenantsService with property/unit validation"
```

---

### Task 2A.4: Tenants controller, RBAC, e2e

**Files:**
- Create: `backend/src/modules/tenants/tenants.controller.ts`
- Modify: `backend/src/modules/tenants/tenants.module.ts` (register controller)
- Test: `backend/test/tenants.e2e-spec.ts`

**Interfaces:**
- Consumes: `TenantsService` (Task 2A.3), `PropertiesController`'s `POST /properties` (Task 2A.2, used only in the e2e test setup to obtain a real `propertyId`/`unitId`), global `JwtAuthGuard`/`RolesGuard`, `@Roles()`.
- Produces: `GET /tenants?search=` (any authenticated role), `GET /tenants/:id` (any authenticated role, propertyId populated), `POST /tenants` (`@Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)`), `PATCH /tenants/:id` (same roles), `DELETE /tenants/:id` (same roles).

- [ ] **Step 1: Write `tenants.controller.ts`**

```typescript
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { TenantsService } from './tenants.service';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

@ApiTags('tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(private tenantsService: TenantsService) {}

  @Get()
  findAll(@Query('search') search?: string) {
    return this.tenantsService.findAll(search);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.tenantsService.findById(id);
  }

  @Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)
  @Post()
  create(@Body() dto: CreateTenantDto) {
    return this.tenantsService.create(dto);
  }

  @Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTenantDto) {
    return this.tenantsService.update(id, dto);
  }

  @Roles(Role.MANAGER, Role.ADMIN, Role.OWNER)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.tenantsService.remove(id);
  }
}
```

- [ ] **Step 2: Register the controller in `tenants.module.ts`**

```typescript
// tenants.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Tenant, TenantSchema } from './schemas/tenant.schema';
import { Property, PropertySchema } from '../properties/schemas/property.schema';
import { TenantsService } from './tenants.service';
import { TenantsController } from './tenants.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: Property.name, schema: PropertySchema },
    ]),
  ],
  controllers: [TenantsController],
  providers: [TenantsService],
  exports: [TenantsService],
})
export class TenantsModule {}
```

- [ ] **Step 3: Write the e2e test — RBAC denial, invalid-unit rejection, CRUD happy path**

```typescript
// test/tenants.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';

describe('Tenants (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let memberAccessToken: string;
  let managerAccessToken: string;
  let propertyId: string;
  let unitId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    const usersService = app.get(UsersService);

    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Mia Member', email: 'mia@bethy.app', password: 'password123' });
    const memberUser = await usersService.findByEmail('mia@bethy.app');
    await usersService.update(memberUser!._id.toString(), { isEmailVerified: true } as any);
    memberAccessToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'mia@bethy.app', password: 'password123' })).body.accessToken;

    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Max Manager', email: 'max@bethy.app', password: 'password123' });
    const managerUser = await usersService.findByEmail('max@bethy.app');
    await usersService.update(managerUser!._id.toString(), { isEmailVerified: true, role: 'MANAGER' } as any);
    managerAccessToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'max@bethy.app', password: 'password123' })).body.accessToken;

    const propertyRes = await request(app.getHttpServer())
      .post('/properties')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: '221B Baker Street', address: 'Baker Street', city: 'London',
        status: 'Leasing', houseType: 'Flat', propertyType: 'Residential', occupancyType: 'Multi-unit',
        units: [{ label: 'Unit A', rentAmount: 1200, status: 'AVAILABLE' }],
      });
    propertyId = propertyRes.body._id;
    unitId = propertyRes.body.units[0]._id;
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
        name: 'John Watson', email: 'john@bethy.app', phone: '0700000000',
        propertyId, unitId, status: 'Current', rentAmount: 1200,
        rentBillingPeriod: 'MONTHLY', rentDueDay: 1,
      })
      .expect(403);
  });

  it('rejects creating a tenant against a non-existent unit', async () => {
    await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'John Watson', email: 'john@bethy.app', phone: '0700000000',
        propertyId, unitId: '64b64e6f6e6f6e6f6e6f6e6f', status: 'Current', rentAmount: 1200,
        rentBillingPeriod: 'MONTHLY', rentDueDay: 1,
      })
      .expect(404);
  });

  it('allows a Manager to create, read, update, and delete a tenant', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({
        name: 'John Watson', email: 'john@bethy.app', phone: '0700000000',
        propertyId, unitId, status: 'Current', rentAmount: 1200,
        rentBillingPeriod: 'MONTHLY', rentDueDay: 1,
      })
      .expect(201);

    const tenantId = createRes.body._id;

    const getRes = await request(app.getHttpServer())
      .get(`/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${memberAccessToken}`)
      .expect(200);
    expect(getRes.body.propertyId.name).toBe('221B Baker Street');

    await request(app.getHttpServer())
      .patch(`/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({ status: 'At risk' })
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('At risk'));

    await request(app.getHttpServer())
      .delete(`/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .expect(200);
  });
});
```

- [ ] **Step 4: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/tenants.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/tenants test/tenants.e2e-spec.ts
git commit -m "feat: add Tenants controller with RBAC-gated mutations"
```

---

### Task 2A.5: Property → Tenant relationship endpoint, delete guard, domain exception

**Files:**
- Create: `backend/src/common/exceptions/property-has-tenants.exception.ts`
- Modify: `backend/src/modules/properties/properties.service.ts` (inject `Tenant` model; add `findTenantsForProperty`; guard `remove`)
- Modify: `backend/src/modules/properties/properties.module.ts` (register `Tenant` schema)
- Modify: `backend/src/modules/properties/properties.controller.ts` (add `GET :id/tenants`)
- Modify: `backend/src/modules/properties/properties.service.spec.ts` (add relationship + delete-guard tests)
- Modify: `backend/test/properties.e2e-spec.ts` (add relationship listing + 409 delete-guard e2e test)

**Interfaces:**
- Consumes: `Tenant` schema class (Task 2A.3) — injected directly as a Mongoose `Model<TenantDocument>` inside `PropertiesModule` (see Design notes above; no dependency on `TenantsModule`/`TenantsService`).
- Produces: `PropertyHasTenantsException` (extends `ConflictException` → 409, formatted by the global `HttpExceptionFilter` as `{ statusCode: 409, message, error: 'Conflict' }`). `PropertiesService.findTenantsForProperty(id: string): Promise<TenantDocument[]>`. Updated `PropertiesService.remove(id: string): Promise<void>` — now throws `PropertyHasTenantsException` if any `Tenant` still references the property. `PropertiesService.countUnits(): Promise<number>` — consumed by Phase 3's `BillingLimitsService`. `GET /properties/:id/tenants` (any authenticated role).

- [ ] **Step 1: Write `PropertyHasTenantsException`**

```typescript
// src/common/exceptions/property-has-tenants.exception.ts
import { ConflictException } from '@nestjs/common';

export class PropertyHasTenantsException extends ConflictException {
  constructor(propertyId: string) {
    super(`Property ${propertyId} cannot be deleted while tenants are still linked to it`);
  }
}
```

- [ ] **Step 2: Extend `properties.service.spec.ts` with failing tests for the relationship and delete guard**

```typescript
// additions to properties.service.spec.ts — update the shared test module setup to also
// provide a Tenant model mock, and import PropertyHasTenantsException:
//
// import { PropertyHasTenantsException } from '../../common/exceptions/property-has-tenants.exception';
// import { Tenant } from '../tenants/schemas/tenant.schema';
//
// const mockTenantModel = { find: jest.fn(), countDocuments: jest.fn() };
//
// beforeEach(...) providers array gains:
//   { provide: getModelToken(Tenant.name), useValue: mockTenantModel },
// and `jest.clearAllMocks()` still runs for both mocks.

describe('PropertiesService — tenant relationship', () => {
  it('lists tenants linked to a property', async () => {
    mockPropertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'p1' }) });
    const findExec = jest.fn().mockResolvedValue([{ _id: 't1', name: 'John Watson' }]);
    mockTenantModel.find.mockReturnValue({ exec: findExec });

    const result = await service.findTenantsForProperty('p1');

    expect(mockTenantModel.find).toHaveBeenCalledWith({ propertyId: 'p1' });
    expect(result).toHaveLength(1);
  });

  it('rejects deleting a property that still has tenants with a 409', async () => {
    mockPropertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'p1' }) });
    mockTenantModel.countDocuments.mockReturnValue({ exec: jest.fn().mockResolvedValue(2) });

    await expect(service.remove('p1')).rejects.toThrow(PropertyHasTenantsException);
    expect(mockPropertyModel.findByIdAndDelete).not.toHaveBeenCalled();
  });

  it('deletes a property with no linked tenants', async () => {
    mockPropertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'p1' }) });
    mockTenantModel.countDocuments.mockReturnValue({ exec: jest.fn().mockResolvedValue(0) });
    mockPropertyModel.findByIdAndDelete.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'p1' }) });

    await service.remove('p1');

    expect(mockPropertyModel.findByIdAndDelete).toHaveBeenCalledWith('p1');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/properties/properties.service.spec.ts`
Expected: FAIL ("service.findTenantsForProperty is not a function"; `remove` doesn't check tenant count)

- [ ] **Step 4: Update `properties.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Property, PropertyDocument } from './schemas/property.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { CreatePropertyDto } from './dto/create-property.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';
import { PropertyHasTenantsException } from '../../common/exceptions/property-has-tenants.exception';

@Injectable()
export class PropertiesService {
  constructor(
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
  ) {}

  findAll(search?: string): Promise<PropertyDocument[]> {
    const filter = search
      ? { $or: [{ name: new RegExp(search, 'i') }, { address: new RegExp(search, 'i') }] }
      : {};
    return this.propertyModel.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findById(id: string): Promise<PropertyDocument> {
    const property = await this.propertyModel.findById(id).exec();
    if (!property) throw new NotFoundException(`Property ${id} not found`);
    return property;
  }

  create(dto: CreatePropertyDto): Promise<PropertyDocument> {
    return this.propertyModel.create(dto);
  }

  async update(id: string, dto: UpdatePropertyDto): Promise<PropertyDocument> {
    const updated = await this.propertyModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!updated) throw new NotFoundException(`Property ${id} not found`);
    return updated;
  }

  async findTenantsForProperty(id: string): Promise<TenantDocument[]> {
    await this.findById(id);
    return this.tenantModel.find({ propertyId: id }).exec();
  }

  async remove(id: string): Promise<void> {
    await this.findById(id);
    const tenantCount = await this.tenantModel.countDocuments({ propertyId: id }).exec();
    if (tenantCount > 0) throw new PropertyHasTenantsException(id);
    await this.propertyModel.findByIdAndDelete(id).exec();
  }

  async countUnits(): Promise<number> {
    const result = await this.propertyModel.aggregate([
      { $project: { unitCount: { $size: { $ifNull: ['$units', []] } } } },
      { $group: { _id: null, total: { $sum: '$unitCount' } } },
    ]);
    return result[0]?.total ?? 0;
  }
}
```

Note: `countUnits()` is added here because Phase 3's `BillingLimitsService` (Task 3.5) consumes `PropertiesService.countUnits(): Promise<number>` to enforce the plan's `unitCap`. Add one more `it(...)` case to `properties.service.spec.ts` covering it: mock `propertyModel.aggregate` to resolve `[{ total: 12 }]` and assert `countUnits()` resolves `12`.

- [ ] **Step 5: Register the `Tenant` schema in `properties.module.ts`**

```typescript
// properties.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Property, PropertySchema } from './schemas/property.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { PropertiesService } from './properties.service';
import { PropertiesController } from './properties.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Property.name, schema: PropertySchema },
      { name: Tenant.name, schema: TenantSchema },
    ]),
  ],
  controllers: [PropertiesController],
  providers: [PropertiesService],
  exports: [PropertiesService],
})
export class PropertiesModule {}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/properties/properties.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Add `GET /properties/:id/tenants` to `properties.controller.ts`**

```typescript
// addition to properties.controller.ts, alongside the other @Get(':id') handler
@Get(':id/tenants')
findTenants(@Param('id') id: string) {
  return this.propertiesService.findTenantsForProperty(id);
}
```

- [ ] **Step 8: Extend `test/properties.e2e-spec.ts` with the relationship endpoint and the 409 delete guard**

```typescript
// append to test/properties.e2e-spec.ts, inside the existing describe block
it('lists tenants linked to a property via GET /properties/:id/tenants, and blocks deletion while linked', async () => {
  const propertyRes = await request(app.getHttpServer())
    .post('/properties')
    .set('Authorization', `Bearer ${managerAccessToken}`)
    .send({
      name: 'Rose Cottage 2', address: 'Rose Lane', city: 'Bath',
      status: 'Leasing', houseType: 'Bungalow', propertyType: 'Residential', occupancyType: 'Multi-unit',
      units: [{ label: 'Unit A', rentAmount: 900, status: 'AVAILABLE' }],
    });
  const linkedPropertyId = propertyRes.body._id;
  const linkedUnitId = propertyRes.body.units[0]._id;

  await request(app.getHttpServer())
    .post('/tenants')
    .set('Authorization', `Bearer ${managerAccessToken}`)
    .send({
      name: 'Irene Adler', email: 'irene@bethy.app', phone: '0711111111',
      propertyId: linkedPropertyId, unitId: linkedUnitId, status: 'Current',
      rentAmount: 900, rentBillingPeriod: 'MONTHLY', rentDueDay: 5,
    })
    .expect(201);

  const tenantsRes = await request(app.getHttpServer())
    .get(`/properties/${linkedPropertyId}/tenants`)
    .set('Authorization', `Bearer ${memberAccessToken}`)
    .expect(200);

  expect(tenantsRes.body).toHaveLength(1);
  expect(tenantsRes.body[0].name).toBe('Irene Adler');

  const deleteRes = await request(app.getHttpServer())
    .delete(`/properties/${linkedPropertyId}`)
    .set('Authorization', `Bearer ${managerAccessToken}`)
    .expect(409);

  expect(deleteRes.body.statusCode).toBe(409);
  expect(deleteRes.body.error).toBe('Conflict');
});
```

- [ ] **Step 9: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/properties.e2e-spec.ts`
Expected: PASS

- [ ] **Step 10: Commit**

```bash
git add src/common/exceptions src/modules/properties test/properties.e2e-spec.ts
git commit -m "feat: add property-to-tenant listing endpoint and 409 delete guard"
```

---

# Phase 2B: Team & Maintenance

Builds `TeamModule` (`src/modules/team/`) and `MaintenanceModule` (`src/modules/maintenance/`), per `context.md` §4.3 and §4.4. Depends on Phase 1's common building blocks (`Role` enum, `JwtAuthGuard`/`RolesGuard`, `@Roles()`/`@Public()`/`@CurrentUser()`, `HttpExceptionFilter`, `UsersService`, `MailService.sendInviteEmail`, `UploadService.uploadFile`) and, for `MaintenanceRequest`'s `propertyId`/`tenantId` refs, on the `Property`/`Tenant` schemas and `PropertiesModule`/`TenantsModule` built in the parallel Phase 2A work — imported here as `import { Property, PropertyDocument } from '../properties/schemas/property.schema'` / `import { PropertiesModule } from '../properties/properties.module'` (and the `Tenant` equivalents), per the standard `MongooseModule.forFeature` re-export convention. Every task follows the same TDD step structure established in Phase 1 (failing test → run → implement → run → commit).

---

### Task 2B.1: TeamModule — TeamMember schema, DTOs, and TeamService

**Files:**
- Create: `backend/src/modules/team/schemas/team-member.schema.ts`
- Create: `backend/src/modules/team/dto/update-team-member.dto.ts`
- Create: `backend/src/modules/team/dto/list-team-query.dto.ts`
- Create: `backend/src/modules/team/team.service.ts`
- Create: `backend/src/modules/team/team.service.spec.ts`
- Modify: `backend/src/modules/users/users.service.ts` (add `updateRole`)
- Modify: `backend/src/modules/users/users.service.spec.ts` (test `updateRole`)

**Interfaces:**
- Consumes: `UsersService.updateRole(id, role)` (added in this task), `Role` enum (Phase 1 Task 2).
- Produces: `TeamMember` schema/document (`userId` ref `User`, `jobTitle`, `department: Department`, `avatarUrl?`, `status: TeamMemberStatus`, `skills: string[]`, `bio?`, `role: Role`, `active: boolean`); `Department`/`TeamMemberStatus` enums. `TeamService.list(query): Promise<TeamMemberDocument[]>`, `findById(id): Promise<TeamMemberDocument>` (throws `NotFoundException`), `update(id, dto): Promise<TeamMemberDocument>`, `remove(id): Promise<TeamMemberDocument>`, `countActiveMembers(): Promise<number>` — consumed by Phase 3's `BillingLimitsService`.
- Consumed by: Task 2B.2 (`TeamController`), Task 2B.3 (`TeamInvitesService`, which creates `TeamMember` docs directly on invite acceptance).

**Design note (documented per task instructions):** `remove()` never deletes the `TeamMember` document or the underlying `User` — it flips `active: false`, resets `status` to `offline`, and demotes both the `TeamMember.role` and the linked `User.role` to `Role.MEMBER`. This preserves the historical link (other collections such as `MaintenanceRequest.timeline` reference actors by name/role, and a removed member's `User` account must still be able to log in with reduced privileges rather than being orphaned) while fully revoking elevated RBAC. There is no endpoint to promote/change an *existing* member's role in this phase — role is set once, at invite-acceptance time (Task 2B.3), and only otherwise changes via this demotion path.

- [ ] **Step 1: Write `team-member.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Role } from '../../../common/enums/role.enum';

export type TeamMemberDocument = TeamMember & Document;

export enum Department {
  PROPERTY_MANAGEMENT = 'Property Management',
  LEASING = 'Leasing',
  MAINTENANCE = 'Maintenance',
  ACCOUNTING = 'Accounting',
  UNASSIGNED = 'Unassigned',
}

export enum TeamMemberStatus {
  ONLINE = 'online',
  AWAY = 'away',
  OFFLINE = 'offline',
}

@Schema({ timestamps: true })
export class TeamMember {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  jobTitle: string;

  @Prop({ type: String, enum: Department, default: Department.UNASSIGNED })
  department: Department;

  @Prop()
  avatarUrl?: string;

  @Prop({ type: String, enum: TeamMemberStatus, default: TeamMemberStatus.OFFLINE })
  status: TeamMemberStatus;

  @Prop({ type: [String], default: [] })
  skills: string[];

  @Prop()
  bio?: string;

  @Prop({ type: String, enum: Role, required: true })
  role: Role;

  @Prop({ default: true })
  active: boolean;
}

export const TeamMemberSchema = SchemaFactory.createForClass(TeamMember);
```

- [ ] **Step 2: Write `update-team-member.dto.ts` and `list-team-query.dto.ts`**

```typescript
// dto/update-team-member.dto.ts
import { IsArray, IsEnum, IsOptional, IsString } from 'class-validator';
import { Department, TeamMemberStatus } from '../schemas/team-member.schema';

export class UpdateTeamMemberDto {
  @IsOptional() @IsString() jobTitle?: string;
  @IsOptional() @IsEnum(Department) department?: Department;
  @IsOptional() @IsEnum(TeamMemberStatus) status?: TeamMemberStatus;
  @IsOptional() @IsArray() @IsString({ each: true }) skills?: string[];
  @IsOptional() @IsString() bio?: string;
}
```

```typescript
// dto/list-team-query.dto.ts
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { Department } from '../schemas/team-member.schema';

export class ListTeamQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsEnum(Department) department?: Department;
}
```

- [ ] **Step 3: Write the failing test for `UsersService.updateRole`**

```typescript
// append to users.service.spec.ts
it('updates a user role', async () => {
  mockModel.findByIdAndUpdate.mockResolvedValue({ _id: '1', role: 'MEMBER' });
  const result = await service.updateRole('1', Role.MEMBER as any);
  expect(mockModel.findByIdAndUpdate).toHaveBeenCalledWith('1', { role: Role.MEMBER }, { new: true });
  expect(result?.role).toBe('MEMBER');
});
```

Add `import { Role } from '../../common/enums/role.enum';` to the top of `users.service.spec.ts`.

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/users/users.service.spec.ts`
Expected: FAIL ("service.updateRole is not a function")

- [ ] **Step 5: Implement `updateRole` in `users.service.ts`**

```typescript
// additions to users.service.ts
// add: import { Role } from '../../common/enums/role.enum';

updateRole(id: string, role: Role): Promise<UserDocument | null> {
  return this.userModel.findByIdAndUpdate(id, { role }, { new: true }).exec();
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/users/users.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write the failing tests for `TeamService`**

```typescript
// team.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { TeamService } from './team.service';
import { TeamMember, Department, TeamMemberStatus } from './schemas/team-member.schema';
import { UsersService } from '../users/users.service';
import { Role } from '../../common/enums/role.enum';

describe('TeamService', () => {
  let service: TeamService;
  const mockModel = { find: jest.fn(), findById: jest.fn() };
  const usersService = { updateRole: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TeamService,
        { provide: getModelToken(TeamMember.name), useValue: mockModel },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();
    service = module.get(TeamService);
    jest.clearAllMocks();
  });

  it('lists team members filtered by department, always excluding inactive members', async () => {
    const exec = jest.fn().mockResolvedValue([{ _id: '1', department: Department.LEASING }]);
    mockModel.find.mockReturnValue({ populate: jest.fn().mockReturnValue({ exec }) });

    const result = await service.list({ department: Department.LEASING });

    expect(mockModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ department: Department.LEASING, active: true }),
    );
    expect(result).toHaveLength(1);
  });

  it('throws NotFoundException when a team member does not exist', async () => {
    mockModel.findById.mockReturnValue({ populate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }) });
    await expect(service.findById('missing')).rejects.toThrow(NotFoundException);
  });

  it('updates profile fields only', async () => {
    const doc: any = { _id: '1', jobTitle: 'Old' };
    doc.save = jest.fn().mockImplementation(() => Promise.resolve(doc));
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    const result = await service.update('1', { jobTitle: 'New' } as any);

    expect(doc.jobTitle).toBe('New');
    expect(result).toBe(doc);
  });

  it('deactivates and demotes on remove, without deleting anything', async () => {
    const doc: any = { _id: '1', userId: 'u1', active: true, role: Role.ADMIN, status: TeamMemberStatus.ONLINE };
    doc.save = jest.fn().mockImplementation(() => Promise.resolve(doc));
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    const result = await service.remove('1');

    expect(result.active).toBe(false);
    expect(result.status).toBe(TeamMemberStatus.OFFLINE);
    expect(result.role).toBe(Role.MEMBER);
    expect(usersService.updateRole).toHaveBeenCalledWith('u1', Role.MEMBER);
  });
});
```

- [ ] **Step 8: Run test to verify it fails**

Run: `npm run test -- src/modules/team/team.service.spec.ts`
Expected: FAIL with "Cannot find module './team.service'"

- [ ] **Step 9: Implement `team.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import { TeamMember, TeamMemberDocument, TeamMemberStatus } from './schemas/team-member.schema';
import { ListTeamQueryDto } from './dto/list-team-query.dto';
import { UpdateTeamMemberDto } from './dto/update-team-member.dto';
import { UsersService } from '../users/users.service';
import { Role } from '../../common/enums/role.enum';

@Injectable()
export class TeamService {
  constructor(
    @InjectModel(TeamMember.name) private teamMemberModel: Model<TeamMemberDocument>,
    private usersService: UsersService,
  ) {}

  list(query: ListTeamQueryDto): Promise<TeamMemberDocument[]> {
    const filter: FilterQuery<TeamMemberDocument> = { active: true };
    if (query.department) filter.department = query.department;
    if (query.search) filter.jobTitle = { $regex: query.search, $options: 'i' };
    return this.teamMemberModel.find(filter).populate('userId', 'name email avatarUrl').exec();
  }

  async findById(id: string): Promise<TeamMemberDocument> {
    const member = await this.teamMemberModel
      .findById(id)
      .populate('userId', 'name email avatarUrl')
      .exec();
    if (!member) throw new NotFoundException('Team member not found');
    return member;
  }

  private async findRaw(id: string): Promise<TeamMemberDocument> {
    const member = await this.teamMemberModel.findById(id).exec();
    if (!member) throw new NotFoundException('Team member not found');
    return member;
  }

  async update(id: string, dto: UpdateTeamMemberDto): Promise<TeamMemberDocument> {
    const member = await this.findRaw(id);
    Object.assign(member, dto);
    return member.save();
  }

  async remove(id: string): Promise<TeamMemberDocument> {
    const member = await this.findRaw(id);
    member.active = false;
    member.status = TeamMemberStatus.OFFLINE;
    member.role = Role.MEMBER;
    await member.save();
    await this.usersService.updateRole(member.userId.toString(), Role.MEMBER);
    return member;
  }

  countActiveMembers(): Promise<number> {
    return this.teamMemberModel.countDocuments({ active: true }).exec();
  }
}
```

Note: `update`/`remove` deliberately re-fetch via `findRaw` (no `.populate()`) rather than reusing `findById` — `userId` would otherwise be replaced by the populated `User` subdocument, breaking `member.userId.toString()` in `remove()`. `countActiveMembers()` is added here because Phase 3's `BillingLimitsService` (Task 3.5) consumes `TeamService.countActiveMembers(): Promise<number>` to enforce the plan's `teamCap`. Add one more `it(...)` case to `team.service.spec.ts` covering it: mock `teamMemberModel.countDocuments` to resolve `3` and assert `countActiveMembers()` resolves `3`.

- [ ] **Step 10: Run test to verify it passes**

Run: `npm run test -- src/modules/team/team.service.spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/team src/modules/users/users.service.ts src/modules/users/users.service.spec.ts
git commit -m "feat: add TeamMember schema and TeamService (list/get/update/remove)"
```

---

### Task 2B.2: TeamController — CRUD endpoints, TeamModule, e2e tests

**Files:**
- Create: `backend/src/modules/team/team.controller.ts`
- Create: `backend/src/modules/team/team.module.ts`
- Create: `backend/test/team.e2e-spec.ts`
- Modify: `backend/src/app.module.ts` (register `TeamModule`)

**Interfaces:**
- Consumes: `TeamService` (Task 2B.1).
- Produces: `GET /team` (any authenticated user; `?search=&department=`), `GET /team/:id`, `PATCH /team/:id` (`@Roles(OWNER, ADMIN, MANAGER)`), `DELETE /team/:id` (`@Roles(OWNER, ADMIN)` — matches `context.md` §3's explicit example "only Owner/Admin can... remove team members").

- [ ] **Step 1: Write `team.controller.ts`**

```typescript
import { Body, Controller, Delete, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { TeamService } from './team.service';
import { ListTeamQueryDto } from './dto/list-team-query.dto';
import { UpdateTeamMemberDto } from './dto/update-team-member.dto';

@ApiTags('team')
@ApiBearerAuth()
@Controller('team')
export class TeamController {
  constructor(private teamService: TeamService) {}

  @Get()
  list(@Query() query: ListTeamQueryDto) {
    return this.teamService.list(query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.teamService.findById(id);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTeamMemberDto) {
    return this.teamService.update(id, dto);
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.teamService.remove(id);
  }
}
```

- [ ] **Step 2: Write `team.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TeamMember, TeamMemberSchema } from './schemas/team-member.schema';
import { TeamService } from './team.service';
import { TeamController } from './team.controller';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: TeamMember.name, schema: TeamMemberSchema }]),
    UsersModule,
  ],
  providers: [TeamService],
  controllers: [TeamController],
  exports: [TeamService],
})
export class TeamModule {}
```

- [ ] **Step 3: Register `TeamModule` in `app.module.ts` imports**

- [ ] **Step 4: Write `test/team.e2e-spec.ts`**

```typescript
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { User, UserDocument } from '../src/modules/users/schemas/user.schema';
import {
  TeamMember,
  TeamMemberDocument,
  Department,
  TeamMemberStatus,
} from '../src/modules/team/schemas/team-member.schema';
import { Role } from '../src/common/enums/role.enum';

describe('Team (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let userModel: Model<UserDocument>;
  let teamMemberModel: Model<TeamMemberDocument>;
  let adminToken: string;
  let memberToken: string;
  let teamMemberId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    userModel = moduleRef.get(getModelToken(User.name));
    teamMemberModel = moduleRef.get(getModelToken(TeamMember.name));

    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Admin User', email: 'admin@bethy.app', password: 'password123' });
    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Member User', email: 'member@bethy.app', password: 'password123' });

    const adminUser = await userModel.findOneAndUpdate(
      { email: 'admin@bethy.app' },
      { role: Role.ADMIN, isEmailVerified: true },
      { new: true },
    );
    await userModel.findOneAndUpdate({ email: 'member@bethy.app' }, { isEmailVerified: true });

    adminToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'admin@bethy.app', password: 'password123' })).body.accessToken;
    memberToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'member@bethy.app', password: 'password123' })).body.accessToken;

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
    expect(res.body.jobTitle).toBe('Senior Property Manager');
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
});
```

- [ ] **Step 5: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/team.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/modules/team/team.controller.ts src/modules/team/team.module.ts src/app.module.ts test/team.e2e-spec.ts
git commit -m "feat: add TeamController CRUD endpoints and TeamModule"
```

---

### Task 2B.3: TeamModule — invite flow (create + accept)

**Files:**
- Create: `backend/src/modules/team/schemas/team-invite.schema.ts`
- Create: `backend/src/modules/team/dto/create-team-invite.dto.ts`
- Create: `backend/src/modules/team/dto/accept-team-invite.dto.ts`
- Create: `backend/src/modules/team/team-invites.service.ts`
- Create: `backend/src/modules/team/team-invites.service.spec.ts`
- Create: `backend/src/modules/team/team-invites.controller.ts`
- Modify: `backend/src/modules/team/team.module.ts` (register invite schema/service/controller, import `AuthModule`/`MailModule`)
- Modify: `backend/test/team.e2e-spec.ts` (add invite-flow cases)

**Interfaces:**
- Consumes: `MailService.sendInviteEmail(to, inviteUrl)` (Phase 1 Task 5), `AuthService.issueTokens(userId, email, role, rememberMe?)` (Phase 1 Task 4), `UsersService.create`/`findByEmail` (Phase 1 Task 3).
- Produces: `TeamInvite` schema (`email`, `role: Role`, `token`, `expiresAt`, `acceptedAt?`). `TeamInvitesService.createInvite(dto): Promise<TeamInviteDocument>`, `acceptInvite(dto): Promise<{ accessToken: string; refreshToken: string }>`. `POST /team/invites` (`@Roles(OWNER, ADMIN, MANAGER)`), `POST /team/invites/accept` (`@Public()`).

**Design note:** the `TeamInvite` schema intentionally stays minimal (per spec: `email, role, token, expiresAt, acceptedAt?`) — it does not carry `jobTitle`/`department`. Those `TeamMember`-only fields are supplied by the invitee themselves at accept time via `AcceptTeamInviteDto` (along with their chosen `name`/`password`), rather than being pre-filled by the inviter. This keeps the invite record a pure "who + what role" token and matches the frontend's invite modal, which only collects an email and a role before sending.

- [ ] **Step 1: Write `team-invite.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { Role } from '../../../common/enums/role.enum';

export type TeamInviteDocument = TeamInvite & Document;

@Schema({ timestamps: true })
export class TeamInvite {
  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: String, enum: Role, required: true })
  role: Role;

  @Prop({ required: true, unique: true })
  token: string;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop()
  acceptedAt?: Date;
}

export const TeamInviteSchema = SchemaFactory.createForClass(TeamInvite);
```

- [ ] **Step 2: Write the invite DTOs**

```typescript
// dto/create-team-invite.dto.ts
import { IsEmail, IsEnum } from 'class-validator';
import { Role } from '../../../common/enums/role.enum';

export class CreateTeamInviteDto {
  @IsEmail() email: string;
  @IsEnum(Role) role: Role;
}
```

```typescript
// dto/accept-team-invite.dto.ts
import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { Department } from '../schemas/team-member.schema';

export class AcceptTeamInviteDto {
  @IsString() token: string;
  @IsString() name: string;
  @IsString() @MinLength(8) password: string;
  @IsString() jobTitle: string;
  @IsOptional() @IsEnum(Department) department?: Department;
}
```

- [ ] **Step 3: Write the failing tests for `TeamInvitesService`**

```typescript
// team-invites.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TeamInvitesService } from './team-invites.service';
import { TeamInvite } from './schemas/team-invite.schema';
import { TeamMember } from './schemas/team-member.schema';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuthService } from '../auth/auth.service';
import { Role } from '../../common/enums/role.enum';

describe('TeamInvitesService', () => {
  let service: TeamInvitesService;
  const inviteModel = { create: jest.fn(), findOne: jest.fn() };
  const teamMemberModel = { create: jest.fn() };
  const usersService = { findByEmail: jest.fn(), create: jest.fn() };
  const mailService = { sendInviteEmail: jest.fn() };
  const authService = { issueTokens: jest.fn() };
  const configService = { get: jest.fn().mockReturnValue('http://localhost:3000') };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TeamInvitesService,
        { provide: getModelToken(TeamInvite.name), useValue: inviteModel },
        { provide: getModelToken(TeamMember.name), useValue: teamMemberModel },
        { provide: UsersService, useValue: usersService },
        { provide: MailService, useValue: mailService },
        { provide: AuthService, useValue: authService },
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();
    service = module.get(TeamInvitesService);
    jest.clearAllMocks();
  });

  describe('createInvite', () => {
    it('rejects inviting a new Owner', async () => {
      await expect(service.createInvite({ email: 'x@bethy.app', role: Role.OWNER }))
        .rejects.toThrow(BadRequestException);
    });

    it('rejects an email that already belongs to a user', async () => {
      usersService.findByEmail.mockResolvedValue({ _id: '1' });
      await expect(service.createInvite({ email: 'x@bethy.app', role: Role.MEMBER }))
        .rejects.toThrow(ConflictException);
    });

    it('creates a pending invite and emails the invite link', async () => {
      usersService.findByEmail.mockResolvedValue(null);
      inviteModel.create.mockResolvedValue({ email: 'x@bethy.app', role: Role.MEMBER, token: 'abc' });

      await service.createInvite({ email: 'x@bethy.app', role: Role.MEMBER });

      expect(inviteModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'x@bethy.app', role: Role.MEMBER }),
      );
      expect(mailService.sendInviteEmail).toHaveBeenCalledWith('x@bethy.app', expect.stringContaining('token='));
    });
  });

  describe('acceptInvite', () => {
    it('rejects an unknown token', async () => {
      inviteModel.findOne.mockResolvedValue(null);
      await expect(service.acceptInvite({
        token: 'bad', name: 'X', password: 'password123', jobTitle: 'Agent',
      })).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an expired invite', async () => {
      inviteModel.findOne.mockResolvedValue({
        email: 'x@bethy.app', role: Role.MEMBER, expiresAt: new Date(Date.now() - 1000),
      });
      await expect(service.acceptInvite({
        token: 'expired', name: 'X', password: 'password123', jobTitle: 'Agent',
      })).rejects.toThrow(UnauthorizedException);
    });

    it('creates a verified User and a TeamMember carrying the invited role', async () => {
      const invite: any = {
        email: 'x@bethy.app', role: Role.MANAGER, expiresAt: new Date(Date.now() + 60000), save: jest.fn(),
      };
      inviteModel.findOne.mockResolvedValue(invite);
      usersService.create.mockResolvedValue({ _id: 'u1', email: 'x@bethy.app', role: Role.MANAGER });
      teamMemberModel.create.mockResolvedValue({});
      authService.issueTokens.mockResolvedValue({ accessToken: 'a', refreshToken: 'r' });

      const result = await service.acceptInvite({
        token: 'ok', name: 'X', password: 'password123', jobTitle: 'Ops Lead',
      });

      expect(usersService.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'x@bethy.app', role: Role.MANAGER, isEmailVerified: true }),
      );
      expect(teamMemberModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'u1', role: Role.MANAGER, jobTitle: 'Ops Lead' }),
      );
      expect(invite.save).toHaveBeenCalled();
      expect(result.accessToken).toBe('a');
    });
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/team/team-invites.service.spec.ts`
Expected: FAIL with "Cannot find module './team-invites.service'"

- [ ] **Step 5: Implement `team-invites.service.ts`**

```typescript
import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { TeamInvite, TeamInviteDocument } from './schemas/team-invite.schema';
import { TeamMember, TeamMemberDocument, Department, TeamMemberStatus } from './schemas/team-member.schema';
import { CreateTeamInviteDto } from './dto/create-team-invite.dto';
import { AcceptTeamInviteDto } from './dto/accept-team-invite.dto';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuthService } from '../auth/auth.service';
import { Role } from '../../common/enums/role.enum';

@Injectable()
export class TeamInvitesService {
  constructor(
    @InjectModel(TeamInvite.name) private inviteModel: Model<TeamInviteDocument>,
    @InjectModel(TeamMember.name) private teamMemberModel: Model<TeamMemberDocument>,
    private usersService: UsersService,
    private mailService: MailService,
    private authService: AuthService,
    private config: ConfigService,
  ) {}

  async createInvite(dto: CreateTeamInviteDto): Promise<TeamInviteDocument> {
    if (dto.role === Role.OWNER) {
      throw new BadRequestException('Cannot invite a member as Owner');
    }
    const existingUser = await this.usersService.findByEmail(dto.email);
    if (existingUser) {
      throw new ConflictException('A user with this email already exists');
    }

    const token = randomBytes(32).toString('hex');
    const invite = await this.inviteModel.create({
      email: dto.email,
      role: dto.role,
      token,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const inviteUrl = `${this.config.get<string>('corsOrigin')}/accept-invite?token=${token}`;
    await this.mailService.sendInviteEmail(dto.email, inviteUrl);

    return invite;
  }

  async acceptInvite(dto: AcceptTeamInviteDto) {
    const invite = await this.inviteModel.findOne({ token: dto.token, acceptedAt: { $exists: false } });
    if (!invite || invite.expiresAt < new Date()) {
      throw new UnauthorizedException('Invalid or expired invite');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.usersService.create({
      name: dto.name,
      email: invite.email,
      passwordHash,
      role: invite.role,
      isEmailVerified: true,
    } as any);

    await this.teamMemberModel.create({
      userId: user._id,
      jobTitle: dto.jobTitle,
      department: dto.department ?? Department.UNASSIGNED,
      status: TeamMemberStatus.OFFLINE,
      skills: [],
      role: invite.role,
      active: true,
    });

    invite.acceptedAt = new Date();
    await invite.save();

    return this.authService.issueTokens(user._id.toString(), user.email, user.role);
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/team/team-invites.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `team-invites.controller.ts`**

```typescript
import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { TeamInvitesService } from './team-invites.service';
import { CreateTeamInviteDto } from './dto/create-team-invite.dto';
import { AcceptTeamInviteDto } from './dto/accept-team-invite.dto';

@ApiTags('team')
@Controller('team/invites')
export class TeamInvitesController {
  constructor(private invitesService: TeamInvitesService) {}

  @ApiBearerAuth()
  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post()
  create(@Body() dto: CreateTeamInviteDto) {
    return this.invitesService.createInvite(dto);
  }

  @Public()
  @Post('accept')
  accept(@Body() dto: AcceptTeamInviteDto) {
    return this.invitesService.acceptInvite(dto);
  }
}
```

- [ ] **Step 8: Wire invites into `team.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TeamMember, TeamMemberSchema } from './schemas/team-member.schema';
import { TeamInvite, TeamInviteSchema } from './schemas/team-invite.schema';
import { TeamService } from './team.service';
import { TeamController } from './team.controller';
import { TeamInvitesService } from './team-invites.service';
import { TeamInvitesController } from './team-invites.controller';
import { UsersModule } from '../users/users.module';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TeamMember.name, schema: TeamMemberSchema },
      { name: TeamInvite.name, schema: TeamInviteSchema },
    ]),
    UsersModule,
    AuthModule,
    MailModule,
  ],
  providers: [TeamService, TeamInvitesService],
  controllers: [TeamController, TeamInvitesController],
  exports: [TeamService],
})
export class TeamModule {}
```

- [ ] **Step 9: Add e2e coverage for the invite flow, overriding `MailService`**

```typescript
// modify test/team.e2e-spec.ts:
// 1. add imports: `import { MailService } from '../src/modules/mail/mail.service';`
// 2. in beforeAll, before `.compile()`, chain:
//    .overrideProvider(MailService).useValue({ sendOtpEmail: jest.fn(), sendInviteEmail: jest.fn() })
// 3. append the following describe block:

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
    expect(res.body.token).toBeDefined();
  });

  it('accepts an invite and provisions a verified User + TeamMember with the invited role', async () => {
    const inviteRes = await request(app.getHttpServer())
      .post('/team/invites')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: 'second-hire@bethy.app', role: Role.MEMBER })
      .expect(201);

    const acceptRes = await request(app.getHttpServer())
      .post('/team/invites/accept')
      .send({
        token: inviteRes.body.token,
        name: 'Second Hire',
        password: 'password123',
        jobTitle: 'Leasing Agent',
        department: 'Leasing',
      })
      .expect(201);

    expect(acceptRes.body.accessToken).toBeDefined();

    const createdUser = await userModel.findOne({ email: 'second-hire@bethy.app' });
    expect(createdUser?.isEmailVerified).toBe(true);

    const createdMember = await teamMemberModel.findOne({ userId: createdUser!._id });
    expect(createdMember?.role).toBe(Role.MEMBER);
  });
});
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/team.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/team test/team.e2e-spec.ts
git commit -m "feat: add team invite create/accept flow via MailService"
```

---

**Follow-up for Phase 3:** `POST /team/invites` currently has no cap on how many pending/active team members can exist. Once `BillingModule` exists, Phase 3 will modify `TeamInvitesService.createInvite` to inject a `BillingLimitsService` (or equivalent exported from `BillingModule`) and check the current active `TeamMember` count plus pending invite count against the workspace's subscribed plan's `teamCap` (per `context.md` §4.6), rejecting over-cap invite creation with `PlanLimitExceededException`. This is a small, additive change to a single method and does not require touching `acceptInvite`, the `TeamMember` schema, or any endpoint signature — it is deferred here only because `BillingModule`/`Subscription`/`Plan` don't exist yet in this phase.

---

### Task 2B.4: MaintenanceModule — schemas, DTOs, seed script, MaintenanceService CRUD

**Files:**
- Create: `backend/src/modules/maintenance/schemas/maintenance-request.schema.ts`
- Create: `backend/src/modules/maintenance/schemas/tradesperson.schema.ts`
- Create: `backend/src/modules/maintenance/dto/create-maintenance-request.dto.ts`
- Create: `backend/src/modules/maintenance/dto/update-maintenance-request.dto.ts`
- Create: `backend/src/modules/maintenance/dto/list-maintenance-query.dto.ts`
- Create: `backend/src/modules/maintenance/maintenance.service.ts`
- Create: `backend/src/modules/maintenance/maintenance.service.spec.ts`
- Create: `backend/scripts/seed-tradespersons.ts`
- Modify: `backend/package.json` (add `seed:tradespersons` script)

**Interfaces:**
- Consumes: `Property`/`PropertyDocument` (Phase 2A, `../properties/schemas/property.schema`), `Tenant`/`TenantDocument` (Phase 2A, `../tenants/schemas/tenant.schema`).
- Produces: `MaintenanceRequest` schema exactly per `context.md` §4.3 (`title, description, category, priority, propertyId, tenantId, status, tradespersonId?, scheduledAt?, feeEstimate?, approvedAt?, completedAt?, verificationNote?, photos: string[], reportedAt, timeline: TimelineEntry[]`), `MaintenanceCategory`/`MaintenancePriority`/`MaintenanceStatus` enums, `Tradesperson` schema (`name, specialty, category, rating, phone, platform`). `MaintenanceService.list(query): Promise<MaintenanceRequestDocument[]>`, `findById(id): Promise<MaintenanceRequestDocument>` (throws `NotFoundException`), `create(dto): Promise<MaintenanceRequestDocument>` (validates `propertyId`/`tenantId` exist, appends the first `timeline` entry), `update(id, dto): Promise<MaintenanceRequestDocument>`, `remove(id): Promise<void>`.
- Consumed by: Task 2B.5 (`MaintenanceController`), Task 2B.6 (state-machine methods added to the same service).

- [ ] **Step 1: Write `maintenance-request.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MaintenanceRequestDocument = MaintenanceRequest & Document;

export enum MaintenanceCategory {
  PLUMBING = 'Plumbing',
  ELECTRICAL = 'Electrical',
  HVAC = 'HVAC',
  APPLIANCE = 'Appliance',
  STRUCTURAL = 'Structural',
  PEST_CONTROL = 'Pest Control',
  GENERAL = 'General',
}

export enum MaintenancePriority {
  LOW = 'Low',
  MEDIUM = 'Medium',
  HIGH = 'High',
  EMERGENCY = 'Emergency',
}

export enum MaintenanceStatus {
  REPORTED = 'REPORTED',
  SCOUTING = 'SCOUTING',
  AWAITING_APPROVAL = 'AWAITING_APPROVAL',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
}

export type TimelineActor = 'tenant' | 'agent' | 'manager';

@Schema({ _id: false })
export class TimelineEntry {
  @Prop({ type: String, enum: ['tenant', 'agent', 'manager'], required: true })
  actor: TimelineActor;

  @Prop({ required: true })
  message: string;

  @Prop({ default: () => new Date() })
  at: Date;
}

export const TimelineEntrySchema = SchemaFactory.createForClass(TimelineEntry);

@Schema({ timestamps: true })
export class MaintenanceRequest {
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) description: string;

  @Prop({ type: String, enum: MaintenanceCategory, required: true })
  category: MaintenanceCategory;

  @Prop({ type: String, enum: MaintenancePriority, required: true })
  priority: MaintenancePriority;

  @Prop({ type: Types.ObjectId, ref: 'Property', required: true })
  propertyId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Tenant', required: true })
  tenantId: Types.ObjectId;

  @Prop({ type: String, enum: MaintenanceStatus, default: MaintenanceStatus.REPORTED })
  status: MaintenanceStatus;

  @Prop({ type: Types.ObjectId, ref: 'Tradesperson' })
  tradespersonId?: Types.ObjectId;

  @Prop() scheduledAt?: Date;
  @Prop() feeEstimate?: number;
  @Prop() approvedAt?: Date;
  @Prop() completedAt?: Date;
  @Prop() verificationNote?: string;

  @Prop({ type: [String], default: [] })
  photos: string[];

  @Prop({ default: () => new Date() })
  reportedAt: Date;

  @Prop({ type: [TimelineEntrySchema], default: [] })
  timeline: TimelineEntry[];
}

export const MaintenanceRequestSchema = SchemaFactory.createForClass(MaintenanceRequest);
```

- [ ] **Step 2: Write `tradesperson.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { MaintenanceCategory } from './maintenance-request.schema';

export type TradespersonDocument = Tradesperson & Document;

@Schema({ timestamps: true })
export class Tradesperson {
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) specialty: string;

  @Prop({ type: String, enum: MaintenanceCategory, required: true })
  category: MaintenanceCategory;

  @Prop({ required: true, min: 0, max: 5 }) rating: number;
  @Prop({ required: true }) phone: string;
  @Prop({ required: true }) platform: string;
}

export const TradespersonSchema = SchemaFactory.createForClass(Tradesperson);
```

- [ ] **Step 3: Write the DTOs**

```typescript
// dto/create-maintenance-request.dto.ts
import { IsEnum, IsMongoId, IsString } from 'class-validator';
import { MaintenanceCategory, MaintenancePriority } from '../schemas/maintenance-request.schema';

export class CreateMaintenanceRequestDto {
  @IsString() title: string;
  @IsString() description: string;
  @IsEnum(MaintenanceCategory) category: MaintenanceCategory;
  @IsEnum(MaintenancePriority) priority: MaintenancePriority;
  @IsMongoId() propertyId: string;
  @IsMongoId() tenantId: string;
}
```

```typescript
// dto/update-maintenance-request.dto.ts
import { PartialType, OmitType } from '@nestjs/mapped-types';
import { CreateMaintenanceRequestDto } from './create-maintenance-request.dto';

export class UpdateMaintenanceRequestDto extends PartialType(
  OmitType(CreateMaintenanceRequestDto, ['propertyId', 'tenantId'] as const),
) {}
```

```typescript
// dto/list-maintenance-query.dto.ts
import { IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { MaintenanceStatus } from '../schemas/maintenance-request.schema';

export class ListMaintenanceQueryDto {
  @IsOptional() @IsEnum(MaintenanceStatus) status?: MaintenanceStatus;
  @IsOptional() @IsMongoId() propertyId?: string;
  @IsOptional() @IsMongoId() tenantId?: string;
}
```

- [ ] **Step 4: Write the failing tests for `MaintenanceService` CRUD**

```typescript
// maintenance.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { MaintenanceService } from './maintenance.service';
import { MaintenanceRequest, MaintenanceCategory, MaintenancePriority, MaintenanceStatus } from './schemas/maintenance-request.schema';
import { Tradesperson } from './schemas/tradesperson.schema';
import { Property } from '../properties/schemas/property.schema';
import { Tenant } from '../tenants/schemas/tenant.schema';

describe('MaintenanceService CRUD', () => {
  let service: MaintenanceService;
  const requestModel = { find: jest.fn(), findById: jest.fn(), create: jest.fn(), findByIdAndUpdate: jest.fn(), findByIdAndDelete: jest.fn() };
  const tradespersonModel = { findById: jest.fn() };
  const propertyModel = { findById: jest.fn() };
  const tenantModel = { findById: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MaintenanceService,
        { provide: getModelToken(MaintenanceRequest.name), useValue: requestModel },
        { provide: getModelToken(Tradesperson.name), useValue: tradespersonModel },
        { provide: getModelToken(Property.name), useValue: propertyModel },
        { provide: getModelToken(Tenant.name), useValue: tenantModel },
      ],
    }).compile();
    service = module.get(MaintenanceService);
    jest.clearAllMocks();
  });

  it('lists requests filtered by status/property/tenant', async () => {
    const exec = jest.fn().mockResolvedValue([{ _id: '1', status: MaintenanceStatus.REPORTED }]);
    requestModel.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ exec }) });

    const result = await service.list({ status: MaintenanceStatus.REPORTED });

    expect(requestModel.find).toHaveBeenCalledWith(expect.objectContaining({ status: MaintenanceStatus.REPORTED }));
    expect(result).toHaveLength(1);
  });

  it('throws NotFoundException for a missing request', async () => {
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.findById('missing')).rejects.toThrow(NotFoundException);
  });

  it('rejects create() when the property does not exist', async () => {
    propertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

    await expect(service.create({
      title: 'Leaky tap', description: 'Kitchen sink', category: MaintenanceCategory.PLUMBING,
      priority: MaintenancePriority.MEDIUM, propertyId: 'p1', tenantId: 't1',
    })).rejects.toThrow(NotFoundException);
  });

  it('creates a request with an initial timeline entry when refs are valid', async () => {
    propertyModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'p1' }) });
    tenantModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 't1' }) });
    requestModel.create.mockResolvedValue({ _id: 'r1', timeline: [{ actor: 'tenant', message: 'x', at: new Date() }] });

    const result = await service.create({
      title: 'Leaky tap', description: 'Kitchen sink', category: MaintenanceCategory.PLUMBING,
      priority: MaintenancePriority.MEDIUM, propertyId: 'p1', tenantId: 't1',
    });

    expect(requestModel.create).toHaveBeenCalledWith(expect.objectContaining({
      status: MaintenanceStatus.REPORTED,
      timeline: expect.arrayContaining([expect.objectContaining({ actor: 'tenant' })]),
    }));
    expect(result.timeline).toHaveLength(1);
  });

  it('deletes a request, throwing if it does not exist', async () => {
    requestModel.findByIdAndDelete.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npm run test -- src/modules/maintenance/maintenance.service.spec.ts`
Expected: FAIL with "Cannot find module './maintenance.service'"

- [ ] **Step 6: Implement `maintenance.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import {
  MaintenanceRequest,
  MaintenanceRequestDocument,
  MaintenanceStatus,
} from './schemas/maintenance-request.schema';
import { Tradesperson, TradespersonDocument } from './schemas/tradesperson.schema';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { ListMaintenanceQueryDto } from './dto/list-maintenance-query.dto';
import { Property, PropertyDocument } from '../properties/schemas/property.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';

@Injectable()
export class MaintenanceService {
  constructor(
    @InjectModel(MaintenanceRequest.name) private requestModel: Model<MaintenanceRequestDocument>,
    @InjectModel(Tradesperson.name) private tradespersonModel: Model<TradespersonDocument>,
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
  ) {}

  list(query: ListMaintenanceQueryDto): Promise<MaintenanceRequestDocument[]> {
    const filter: FilterQuery<MaintenanceRequestDocument> = {};
    if (query.status) filter.status = query.status;
    if (query.propertyId) filter.propertyId = query.propertyId;
    if (query.tenantId) filter.tenantId = query.tenantId;
    return this.requestModel.find(filter).sort({ reportedAt: -1 }).exec();
  }

  async findById(id: string): Promise<MaintenanceRequestDocument> {
    const request = await this.requestModel.findById(id).exec();
    if (!request) throw new NotFoundException('Maintenance request not found');
    return request;
  }

  async create(dto: CreateMaintenanceRequestDto): Promise<MaintenanceRequestDocument> {
    const property = await this.propertyModel.findById(dto.propertyId).exec();
    if (!property) throw new NotFoundException('Property not found');
    const tenant = await this.tenantModel.findById(dto.tenantId).exec();
    if (!tenant) throw new NotFoundException('Tenant not found');

    return this.requestModel.create({
      ...dto,
      status: MaintenanceStatus.REPORTED,
      photos: [],
      reportedAt: new Date(),
      timeline: [{ actor: 'tenant', message: `Reported: ${dto.title}`, at: new Date() }],
    });
  }

  async update(id: string, dto: UpdateMaintenanceRequestDto): Promise<MaintenanceRequestDocument> {
    const request = await this.requestModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!request) throw new NotFoundException('Maintenance request not found');
    return request;
  }

  async remove(id: string): Promise<void> {
    const result = await this.requestModel.findByIdAndDelete(id).exec();
    if (!result) throw new NotFoundException('Maintenance request not found');
  }

  async addPhoto(id: string, url: string): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    request.photos.push(url);
    return request.save();
  }
}
```

- [ ] **Step 7: Run test to verify it passes**

Run: `npm run test -- src/modules/maintenance/maintenance.service.spec.ts`
Expected: PASS

- [ ] **Step 8: Write the `Tradesperson` seed script**

```typescript
// backend/scripts/seed-tradespersons.ts
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { Tradesperson, TradespersonDocument } from '../src/modules/maintenance/schemas/tradesperson.schema';
import { MaintenanceCategory } from '../src/modules/maintenance/schemas/maintenance-request.schema';

const ROSTER = [
  { name: 'Dave Plumb', specialty: 'Pipe repair & installation', category: MaintenanceCategory.PLUMBING, rating: 4.8, phone: '+44 7700 900001', platform: 'FixNetwork' },
  { name: 'Elena Sparks', specialty: 'Wiring & fault diagnostics', category: MaintenanceCategory.ELECTRICAL, rating: 4.9, phone: '+44 7700 900002', platform: 'FixNetwork' },
  { name: 'Tom Coolman', specialty: 'HVAC servicing', category: MaintenanceCategory.HVAC, rating: 4.6, phone: '+44 7700 900003', platform: 'FixNetwork' },
  { name: 'Priya Fixit', specialty: 'Appliance repair', category: MaintenanceCategory.APPLIANCE, rating: 4.7, phone: '+44 7700 900004', platform: 'FixNetwork' },
  { name: 'Marcus Stone', specialty: 'Structural & masonry', category: MaintenanceCategory.STRUCTURAL, rating: 4.5, phone: '+44 7700 900005', platform: 'FixNetwork' },
  { name: 'Nina Pestaway', specialty: 'Pest control & prevention', category: MaintenanceCategory.PEST_CONTROL, rating: 4.8, phone: '+44 7700 900006', platform: 'FixNetwork' },
  { name: 'Sam Allrounder', specialty: 'General handyman', category: MaintenanceCategory.GENERAL, rating: 4.4, phone: '+44 7700 900007', platform: 'FixNetwork' },
];

async function seed() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const model = app.get<Model<TradespersonDocument>>(getModelToken(Tradesperson.name));

  for (const entry of ROSTER) {
    await model.updateOne({ name: entry.name }, { $set: entry }, { upsert: true }).exec();
  }

  console.log(`Seeded ${ROSTER.length} tradespersons.`);
  await app.close();
}

seed();
```

This mirrors the Plan-tier seeding approach referenced in `context.md` §5 ("a seed script for the three `Plan` tiers") — a standalone script that boots a Nest application context, resolves the Mongoose model token directly, and upserts fixture rows so it's safe to re-run.

- [ ] **Step 9: Add the npm script**

In `backend/package.json` `scripts`, add:

```json
"seed:tradespersons": "ts-node scripts/seed-tradespersons.ts"
```

- [ ] **Step 10: Commit**

```bash
git add src/modules/maintenance scripts/seed-tradespersons.ts package.json
git commit -m "feat: add MaintenanceRequest/Tradesperson schemas, DTOs, MaintenanceService CRUD, and tradesperson seed script"
```

---

### Task 2B.5: MaintenanceController — CRUD endpoints, photo upload, MaintenanceModule, e2e tests

**Files:**
- Create: `backend/src/modules/maintenance/maintenance.controller.ts`
- Create: `backend/src/modules/maintenance/maintenance.module.ts`
- Create: `backend/test/maintenance.e2e-spec.ts`
- Modify: `backend/src/app.module.ts` (register `MaintenanceModule`)

**Interfaces:**
- Consumes: `MaintenanceService` (Task 2B.4), `UploadService.uploadFile(buffer, folder)` (Phase 1 Task 9), `PropertiesModule`/`TenantsModule` (Phase 2A).
- Produces: `GET /maintenance` (`?status=&propertyId=&tenantId=`), `GET /maintenance/:id`, `POST /maintenance`, `PATCH /maintenance/:id` (report fields only — `title/description/category/priority`), `DELETE /maintenance/:id` (`@Roles(OWNER, ADMIN, MANAGER)`), `POST /maintenance/:id/photos` (multipart, `@UseInterceptors(FileInterceptor('file'))`, pushes the uploaded Cloudinary URL into `photos[]`).

- [ ] **Step 1: Write `maintenance.controller.ts`**

```typescript
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { MaintenanceService } from './maintenance.service';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { ListMaintenanceQueryDto } from './dto/list-maintenance-query.dto';
import { UploadService } from '../upload/upload.service';

@ApiTags('maintenance')
@ApiBearerAuth()
@Controller('maintenance')
export class MaintenanceController {
  constructor(
    private maintenanceService: MaintenanceService,
    private uploadService: UploadService,
  ) {}

  @Get()
  list(@Query() query: ListMaintenanceQueryDto) {
    return this.maintenanceService.list(query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.maintenanceService.findById(id);
  }

  @Post()
  create(@Body() dto: CreateMaintenanceRequestDto) {
    return this.maintenanceService.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateMaintenanceRequestDto) {
    return this.maintenanceService.update(id, dto);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.maintenanceService.remove(id);
  }

  @Post(':id/photos')
  @UseInterceptors(FileInterceptor('file'))
  async uploadPhoto(@Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file provided');
    const { url } = await this.uploadService.uploadFile(file.buffer, 'maintenance-photos');
    return this.maintenanceService.addPhoto(id, url);
  }
}
```

- [ ] **Step 2: Write `maintenance.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MaintenanceRequest, MaintenanceRequestSchema } from './schemas/maintenance-request.schema';
import { Tradesperson, TradespersonSchema } from './schemas/tradesperson.schema';
import { MaintenanceService } from './maintenance.service';
import { MaintenanceController } from './maintenance.controller';
import { PropertiesModule } from '../properties/properties.module';
import { TenantsModule } from '../tenants/tenants.module';
import { UploadModule } from '../upload/upload.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MaintenanceRequest.name, schema: MaintenanceRequestSchema },
      { name: Tradesperson.name, schema: TradespersonSchema },
    ]),
    PropertiesModule,
    TenantsModule,
    UploadModule,
  ],
  providers: [MaintenanceService],
  controllers: [MaintenanceController],
  exports: [MaintenanceService],
})
export class MaintenanceModule {}
```

- [ ] **Step 3: Register `MaintenanceModule` in `app.module.ts` imports**

- [ ] **Step 4: Write `test/maintenance.e2e-spec.ts`**

```typescript
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { Property, PropertyDocument } from '../src/modules/properties/schemas/property.schema';
import { Tenant, TenantDocument } from '../src/modules/tenants/schemas/tenant.schema';
import { MaintenanceCategory, MaintenancePriority } from '../src/modules/maintenance/schemas/maintenance-request.schema';

describe('Maintenance (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let accessToken: string;
  let propertyId: string;
  let tenantId: string;
  let requestId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    const propertyModel: Model<PropertyDocument> = moduleRef.get(getModelToken(Property.name));
    const tenantModel: Model<TenantDocument> = moduleRef.get(getModelToken(Tenant.name));

    await request(app.getHttpServer()).post('/auth/register')
      .send({ name: 'Manager User', email: 'manager@bethy.app', password: 'password123' });
    const userModel = moduleRef.get(getModelToken('User'));
    await userModel.findOneAndUpdate({ email: 'manager@bethy.app' }, { isEmailVerified: true, role: 'MANAGER' });
    accessToken = (await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'manager@bethy.app', password: 'password123' })).body.accessToken;

    const property = await propertyModel.create({
      name: '12 Elm Street', address: '12 Elm Street', city: 'London', status: 'Occupied',
      houseType: 'Terraced', propertyType: 'Residential', occupancyType: 'Family let', units: [],
    });
    propertyId = property._id.toString();

    const tenant = await tenantModel.create({
      name: 'Jamie Rivers', email: 'jamie@example.com', phone: '+44 7700 900123',
      propertyId: property._id, status: 'Current', rentAmount: 1200,
      rentBillingPeriod: 'MONTHLY', rentDueDay: 1,
    });
    tenantId = tenant._id.toString();
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('creates a maintenance request with a valid property/tenant and an initial timeline entry', async () => {
    const res = await request(app.getHttpServer())
      .post('/maintenance')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Leaking kitchen tap', description: 'Constant drip under the sink',
        category: MaintenanceCategory.PLUMBING, priority: MaintenancePriority.MEDIUM,
        propertyId, tenantId,
      })
      .expect(201);

    expect(res.body.status).toBe('REPORTED');
    expect(res.body.timeline).toHaveLength(1);
    requestId = res.body._id;
  });

  it('rejects creation with a non-existent property', async () => {
    await request(app.getHttpServer())
      .post('/maintenance')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Ghost request', description: 'n/a', category: MaintenanceCategory.GENERAL,
        priority: MaintenancePriority.LOW, propertyId: '64b000000000000000000000', tenantId,
      })
      .expect(404);
  });

  it('lists requests filterable by property', async () => {
    const res = await request(app.getHttpServer())
      .get('/maintenance')
      .query({ propertyId })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(res.body.length).toBeGreaterThanOrEqual(1);
  });

  it('updates report fields only', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/maintenance/${requestId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ description: 'Drip has worsened overnight' })
      .expect(200);
    expect(res.body.description).toBe('Drip has worsened overnight');
  });

  it('uploads a photo and pushes its URL onto photos[]', async () => {
    const res = await request(app.getHttpServer())
      .post(`/maintenance/${requestId}/photos`)
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('fake-image-bytes'), 'leak.png')
      .expect(201);
    expect(Array.isArray(res.body.photos)).toBe(true);
  });
});
```

Note: `POST /maintenance/:id/photos` calls the real `UploadService`/Cloudinary in this e2e test as written; if Cloudinary credentials aren't available in CI, override `UploadService` in the testing module (`.overrideProvider(UploadService).useValue({ uploadFile: jest.fn().mockResolvedValue({ url: 'https://res.cloudinary.com/test/leak.png', publicId: 'bethy/test/leak' }) })`) the same way `MailService` was overridden for OTP/invite e2e tests.

- [ ] **Step 5: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/maintenance.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/modules/maintenance/maintenance.controller.ts src/modules/maintenance/maintenance.module.ts src/app.module.ts test/maintenance.e2e-spec.ts
git commit -m "feat: add MaintenanceController CRUD endpoints, photo upload, and MaintenanceModule"
```

---

### Task 2B.6: Maintenance state machine — `InvalidStatusTransitionException` + transition service methods

**Files:**
- Create: `backend/src/common/exceptions/invalid-status-transition.exception.ts`
- Create: `backend/src/modules/maintenance/dto/match-tradesperson.dto.ts`
- Create: `backend/src/modules/maintenance/dto/complete-maintenance.dto.ts`
- Modify: `backend/src/modules/maintenance/maintenance.service.ts` (add transition methods)
- Modify: `backend/src/modules/maintenance/maintenance.service.spec.ts` (add state-machine tests)

**Interfaces:**
- Produces: `InvalidStatusTransitionException` (extends `BadRequestException`, maps to `400`). `MaintenanceService.startScouting(id): Promise<MaintenanceRequestDocument>` (REPORTED→SCOUTING), `matchTradesperson(id, dto): Promise<MaintenanceRequestDocument>` (SCOUTING→AWAITING_APPROVAL), `approve(id): Promise<MaintenanceRequestDocument>` (AWAITING_APPROVAL→IN_PROGRESS), `decline(id): Promise<MaintenanceRequestDocument>` (AWAITING_APPROVAL→SCOUTING, clears `tradespersonId`/`scheduledAt`/`feeEstimate`), `complete(id, dto): Promise<MaintenanceRequestDocument>` (IN_PROGRESS→COMPLETED). Every transition appends a `timeline` entry and rejects illegal current-status/target-status pairs via `InvalidStatusTransitionException`.
- Consumed by: Task 2B.7 (`MaintenanceController` transition endpoints).

- [ ] **Step 1: Write `invalid-status-transition.exception.ts`**

```typescript
import { BadRequestException } from '@nestjs/common';

export class InvalidStatusTransitionException extends BadRequestException {
  constructor(from: string, to: string) {
    super(`Cannot transition maintenance request from ${from} to ${to}`);
  }
}
```

- [ ] **Step 2: Write the transition DTOs**

```typescript
// dto/match-tradesperson.dto.ts
import { IsDateString, IsMongoId, IsNumber, Min } from 'class-validator';

export class MatchTradespersonDto {
  @IsMongoId() tradespersonId: string;
  @IsDateString() scheduledAt: string;
  @IsNumber() @Min(0) feeEstimate: number;
}
```

```typescript
// dto/complete-maintenance.dto.ts
import { IsString } from 'class-validator';

export class CompleteMaintenanceDto {
  @IsString() verificationNote: string;
}
```

- [ ] **Step 3: Write the failing tests for the state machine**

```typescript
// append to maintenance.service.spec.ts
describe('MaintenanceService state machine', () => {
  function buildRequest(status: MaintenanceStatus) {
    const doc: any = { _id: 'r1', status, timeline: [] };
    doc.save = jest.fn().mockImplementation(() => Promise.resolve(doc));
    return doc;
  }

  it('allows REPORTED -> SCOUTING and appends a timeline entry', async () => {
    const doc = buildRequest(MaintenanceStatus.REPORTED);
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    const result = await service.startScouting('r1');

    expect(result.status).toBe(MaintenanceStatus.SCOUTING);
    expect(result.timeline).toHaveLength(1);
  });

  it('rejects an illegal jump from SCOUTING straight to IN_PROGRESS', async () => {
    const doc = buildRequest(MaintenanceStatus.SCOUTING);
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    await expect(service.approve('r1')).rejects.toThrow(InvalidStatusTransitionException);
  });

  it('matches a tradesperson, moving SCOUTING -> AWAITING_APPROVAL', async () => {
    const doc = buildRequest(MaintenanceStatus.SCOUTING);
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });
    tradespersonModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'tp1', name: 'Dave Plumb' }) });

    const result = await service.matchTradesperson('r1', {
      tradespersonId: 'tp1', scheduledAt: '2026-08-10T10:00:00.000Z', feeEstimate: 120,
    });

    expect(result.status).toBe(MaintenanceStatus.AWAITING_APPROVAL);
    expect(result.tradespersonId).toBe('tp1');
    expect(result.feeEstimate).toBe(120);
  });

  it('approves AWAITING_APPROVAL -> IN_PROGRESS and stamps approvedAt', async () => {
    const doc = buildRequest(MaintenanceStatus.AWAITING_APPROVAL);
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    const result = await service.approve('r1');

    expect(result.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(result.approvedAt).toBeInstanceOf(Date);
  });

  it('declines AWAITING_APPROVAL -> SCOUTING and clears the tradesperson match', async () => {
    const doc = buildRequest(MaintenanceStatus.AWAITING_APPROVAL);
    doc.tradespersonId = 'tp1';
    doc.scheduledAt = new Date();
    doc.feeEstimate = 120;
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    const result = await service.decline('r1');

    expect(result.status).toBe(MaintenanceStatus.SCOUTING);
    expect(result.tradespersonId).toBeUndefined();
    expect(result.scheduledAt).toBeUndefined();
    expect(result.feeEstimate).toBeUndefined();
  });

  it('completes IN_PROGRESS -> COMPLETED with a verification note', async () => {
    const doc = buildRequest(MaintenanceStatus.IN_PROGRESS);
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    const result = await service.complete('r1', { verificationNote: 'Tenant confirmed the fix' });

    expect(result.status).toBe(MaintenanceStatus.COMPLETED);
    expect(result.completedAt).toBeInstanceOf(Date);
    expect(result.verificationNote).toBe('Tenant confirmed the fix');
  });

  it('rejects any transition once a request is COMPLETED', async () => {
    const doc = buildRequest(MaintenanceStatus.COMPLETED);
    requestModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc) });

    await expect(service.startScouting('r1')).rejects.toThrow(InvalidStatusTransitionException);
  });
});
```

Add `import { InvalidStatusTransitionException } from '../../common/exceptions/invalid-status-transition.exception';` to the top of `maintenance.service.spec.ts`.

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/maintenance/maintenance.service.spec.ts`
Expected: FAIL ("service.startScouting is not a function")

- [ ] **Step 5: Add the state-machine methods to `maintenance.service.ts`**

```typescript
// additions to maintenance.service.ts
// add imports:
// import { MatchTradespersonDto } from './dto/match-tradesperson.dto';
// import { CompleteMaintenanceDto } from './dto/complete-maintenance.dto';
// import { InvalidStatusTransitionException } from '../../common/exceptions/invalid-status-transition.exception';

private static readonly LEGAL_TRANSITIONS: Record<MaintenanceStatus, MaintenanceStatus[]> = {
  [MaintenanceStatus.REPORTED]: [MaintenanceStatus.SCOUTING],
  [MaintenanceStatus.SCOUTING]: [MaintenanceStatus.AWAITING_APPROVAL],
  [MaintenanceStatus.AWAITING_APPROVAL]: [MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.SCOUTING],
  [MaintenanceStatus.IN_PROGRESS]: [MaintenanceStatus.COMPLETED],
  [MaintenanceStatus.COMPLETED]: [],
};

private assertTransition(current: MaintenanceStatus, target: MaintenanceStatus): void {
  const legal = MaintenanceService.LEGAL_TRANSITIONS[current] ?? [];
  if (!legal.includes(target)) {
    throw new InvalidStatusTransitionException(current, target);
  }
}

async startScouting(id: string): Promise<MaintenanceRequestDocument> {
  const request = await this.findById(id);
  this.assertTransition(request.status, MaintenanceStatus.SCOUTING);
  request.status = MaintenanceStatus.SCOUTING;
  request.timeline.push({ actor: 'manager', message: 'Sourcing a tradesperson', at: new Date() });
  return request.save();
}

async matchTradesperson(id: string, dto: MatchTradespersonDto): Promise<MaintenanceRequestDocument> {
  const request = await this.findById(id);
  this.assertTransition(request.status, MaintenanceStatus.AWAITING_APPROVAL);
  const tradesperson = await this.tradespersonModel.findById(dto.tradespersonId).exec();
  if (!tradesperson) throw new NotFoundException('Tradesperson not found');

  request.status = MaintenanceStatus.AWAITING_APPROVAL;
  request.tradespersonId = tradesperson._id;
  request.scheduledAt = new Date(dto.scheduledAt);
  request.feeEstimate = dto.feeEstimate;
  request.timeline.push({
    actor: 'agent',
    message: `Matched with ${tradesperson.name}, scheduled for ${dto.scheduledAt}`,
    at: new Date(),
  });
  return request.save();
}

async approve(id: string): Promise<MaintenanceRequestDocument> {
  const request = await this.findById(id);
  this.assertTransition(request.status, MaintenanceStatus.IN_PROGRESS);
  request.status = MaintenanceStatus.IN_PROGRESS;
  request.approvedAt = new Date();
  request.timeline.push({ actor: 'manager', message: 'Approved — work in progress', at: new Date() });
  return request.save();
}

async decline(id: string): Promise<MaintenanceRequestDocument> {
  const request = await this.findById(id);
  this.assertTransition(request.status, MaintenanceStatus.SCOUTING);
  request.status = MaintenanceStatus.SCOUTING;
  request.tradespersonId = undefined;
  request.scheduledAt = undefined;
  request.feeEstimate = undefined;
  request.timeline.push({ actor: 'manager', message: 'Declined match — back to sourcing', at: new Date() });
  return request.save();
}

async complete(id: string, dto: CompleteMaintenanceDto): Promise<MaintenanceRequestDocument> {
  const request = await this.findById(id);
  this.assertTransition(request.status, MaintenanceStatus.COMPLETED);
  request.status = MaintenanceStatus.COMPLETED;
  request.completedAt = new Date();
  request.verificationNote = dto.verificationNote;
  request.timeline.push({ actor: 'manager', message: 'Marked complete', at: new Date() });
  return request.save();
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/maintenance/maintenance.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/common/exceptions src/modules/maintenance/dto src/modules/maintenance/maintenance.service.ts src/modules/maintenance/maintenance.service.spec.ts
git commit -m "feat: add InvalidStatusTransitionException and maintenance status state machine"
```

---

### Task 2B.7: Maintenance state machine — controller endpoints + e2e tests

**Files:**
- Modify: `backend/src/modules/maintenance/maintenance.controller.ts` (add transition endpoints)
- Modify: `backend/test/maintenance.e2e-spec.ts` (add legal-path + illegal-transition-rejected cases)

**Interfaces:**
- Consumes: `MaintenanceService.startScouting/matchTradesperson/approve/decline/complete` (Task 2B.6).
- Produces: `POST /maintenance/:id/start-scouting`, `POST /maintenance/:id/match-tradesperson`, `POST /maintenance/:id/approve`, `POST /maintenance/:id/decline`, `POST /maintenance/:id/complete` — all `@Roles(OWNER, ADMIN, MANAGER)` (state-changing actions are a manager-level responsibility, consistent with `context.md` §3's general RBAC intent, mirroring the `@Roles` restriction already used for `DELETE /maintenance/:id`).

- [ ] **Step 1: Add the transition endpoints to `maintenance.controller.ts`**

```typescript
// additions to maintenance.controller.ts
// add imports: MatchTradespersonDto, CompleteMaintenanceDto

@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
@Post(':id/start-scouting')
startScouting(@Param('id') id: string) {
  return this.maintenanceService.startScouting(id);
}

@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
@Post(':id/match-tradesperson')
matchTradesperson(@Param('id') id: string, @Body() dto: MatchTradespersonDto) {
  return this.maintenanceService.matchTradesperson(id, dto);
}

@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
@Post(':id/approve')
approve(@Param('id') id: string) {
  return this.maintenanceService.approve(id);
}

@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
@Post(':id/decline')
decline(@Param('id') id: string) {
  return this.maintenanceService.decline(id);
}

@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
@Post(':id/complete')
complete(@Param('id') id: string, @Body() dto: CompleteMaintenanceDto) {
  return this.maintenanceService.complete(id, dto);
}
```

- [ ] **Step 2: Seed a tradesperson directly via the injected model and append the transition walk to `test/maintenance.e2e-spec.ts`**

```typescript
// modify test/maintenance.e2e-spec.ts:
// 1. add imports:
//    import { Tradesperson, TradespersonDocument } from '../src/modules/maintenance/schemas/tradesperson.schema';
// 2. in beforeAll, after the tenant is created, seed a tradesperson and capture its id:
//    const tradespersonModel: Model<TradespersonDocument> = moduleRef.get(getModelToken(Tradesperson.name));
//    const tradesperson = await tradespersonModel.create({
//      name: 'Dave Plumb', specialty: 'Pipe repair', category: MaintenanceCategory.PLUMBING,
//      rating: 4.8, phone: '+44 7700 900001', platform: 'FixNetwork',
//    });
//    let tradespersonId = tradesperson._id.toString(); // declare alongside the other `let` ids at the top
// 3. append the following test cases:

it('rejects an illegal transition straight from REPORTED to approve', async () => {
  await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/approve`)
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(400);
});

it('walks the full legal state machine: SCOUTING -> AWAITING_APPROVAL -> IN_PROGRESS -> COMPLETED', async () => {
  await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/start-scouting`)
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(201)
    .expect((res) => { if (res.body.status !== 'SCOUTING') throw new Error('expected SCOUTING'); });

  const matched = await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/match-tradesperson`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ tradespersonId, scheduledAt: '2026-08-10T10:00:00.000Z', feeEstimate: 120 })
    .expect(201);
  expect(matched.body.status).toBe('AWAITING_APPROVAL');

  const declined = await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/decline`)
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(201);
  expect(declined.body.status).toBe('SCOUTING');
  expect(declined.body.tradespersonId).toBeFalsy();

  await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/match-tradesperson`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ tradespersonId, scheduledAt: '2026-08-11T10:00:00.000Z', feeEstimate: 130 })
    .expect(201);

  const approved = await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/approve`)
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(201);
  expect(approved.body.status).toBe('IN_PROGRESS');

  const completed = await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/complete`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ verificationNote: 'Tenant confirmed the fix' })
    .expect(201);
  expect(completed.body.status).toBe('COMPLETED');
  expect(completed.body.timeline.length).toBeGreaterThanOrEqual(5);
});

it('rejects any further transition once COMPLETED', async () => {
  await request(app.getHttpServer())
    .post(`/maintenance/${requestId}/start-scouting`)
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(400);
});
```

- [ ] **Step 3: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/maintenance.e2e-spec.ts`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add src/modules/maintenance/maintenance.controller.ts test/maintenance.e2e-spec.ts
git commit -m "feat: add maintenance status transition endpoints with e2e coverage for legal and illegal paths"
```

---

# Phase 3: Billing

Everything in Phase 3 depends on Phase 1's common building blocks (`Role` enum, `JwtAuthGuard`, `RolesGuard`, `@Roles()`, `@Public()`, `@CurrentUser()`, `HttpExceptionFilter`, `ConfigService`) and on the `stripe` SDK already installed in Phase 1 Task 1. It builds the **BillingModule** (`src/modules/billing/`): the seeded `Plan` catalog, the singleton `Subscription`, Stripe-webhook-populated `Invoice` records, real Stripe Checkout integration, and server-side `unitCap`/`teamCap` enforcement, per `context.md` §2 and §4.6.

**Assumed Phase 2 interfaces** (owned by the parallel Phase 2A `PropertiesModule` and Phase 2B `TeamModule` tasks, not implemented in this section): `PropertiesService.countUnits(): Promise<number>` — total count of `units` subdocuments across all `Property` documents; `TeamService.countActiveMembers(): Promise<number>` — count of non-pending `TeamMember` documents. This section imports both classes by their expected module paths (`../properties/properties.service`, `../team/team.service`). Those files must exist by the time Phase 3 is integrated — exactly as Phase 1 Task 6 referenced `JwtAuthGuard` before Task 8 created it, this stays unbuildable in isolation until Phase 2A/2B land, which is expected given the phases run in parallel.

---

### Task 3.1: Plan schema + seed script

**Files:**
- Create: `backend/src/modules/billing/schemas/plan.schema.ts`
- Create: `backend/src/modules/billing/seed-plans.ts`
- Create: `backend/src/modules/billing/seed-plans.spec.ts`
- Modify: `backend/package.json` (add `seed:plans` script, add `ts-node` dev dependency)

**Interfaces:**
- Produces: `Plan`/`PlanDocument` schema (`key: 'pro'|'business'|'enterprise', name, price, period, unitCap: number|null, teamCap: number|null, features: string[]`), `PLAN_SEED_DATA`, `seedPlans(planModel: Model<PlanDocument>): Promise<void>` (idempotent upsert by `key`), npm script `seed:plans`.
- Consumed by: Task 3.2 (`Subscription.planId` references `Plan`), Task 3.6 (`GET /billing/plans`).

- [ ] **Step 1: Install `ts-node` as a dev dependency (needed to run the standalone seed script)**

Run:
```bash
cd backend
npm install -D ts-node
```

- [ ] **Step 2: Write `plan.schema.ts`**

```typescript
// src/modules/billing/schemas/plan.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PlanKey = 'pro' | 'business' | 'enterprise';
export type PlanDocument = Plan & Document;

@Schema({ timestamps: true })
export class Plan {
  @Prop({ required: true, unique: true, enum: ['pro', 'business', 'enterprise'] })
  key: PlanKey;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  price: number;

  @Prop({ required: true })
  period: string;

  @Prop({ type: Number, default: null })
  unitCap: number | null;

  @Prop({ type: Number, default: null })
  teamCap: number | null;

  @Prop({ type: [String], default: [] })
  features: string[];
}

export const PlanSchema = SchemaFactory.createForClass(Plan);
```

Note: `unitCap`/`teamCap` of `null` means unlimited (enterprise tier) — every cap-check in Task 3.5 treats `null` as "no limit", never as "zero allowed".

- [ ] **Step 3: Write the failing test for `seedPlans`**

```typescript
// src/modules/billing/seed-plans.spec.ts
import { seedPlans, PLAN_SEED_DATA } from './seed-plans';

describe('seedPlans', () => {
  it('defines exactly three plan tiers: pro, business, enterprise', () => {
    expect(PLAN_SEED_DATA.map((p) => p.key)).toEqual(['pro', 'business', 'enterprise']);
  });

  it('upserts each tier with the exact caps from context.md', async () => {
    const findOneAndUpdate = jest.fn().mockResolvedValue({});
    const planModel = { findOneAndUpdate } as any;

    await seedPlans(planModel);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(3);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { key: 'pro' },
      { $set: expect.objectContaining({ unitCap: 10, teamCap: 2 }) },
      { upsert: true, new: true },
    );
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { key: 'business' },
      { $set: expect.objectContaining({ unitCap: 100, teamCap: 5 }) },
      { upsert: true, new: true },
    );
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { key: 'enterprise' },
      { $set: expect.objectContaining({ unitCap: null, teamCap: null }) },
      { upsert: true, new: true },
    );
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/billing/seed-plans.spec.ts`
Expected: FAIL with "Cannot find module './seed-plans'"

- [ ] **Step 5: Implement `seed-plans.ts`**

```typescript
// src/modules/billing/seed-plans.ts
import mongoose, { Model } from 'mongoose';
import { Plan, PlanDocument, PlanSchema } from './schemas/plan.schema';

export const PLAN_SEED_DATA: Plan[] = [
  {
    key: 'pro',
    name: 'Pro',
    price: 49,
    period: 'month',
    unitCap: 10,
    teamCap: 2,
    features: [
      'Up to 10 units',
      'Up to 2 team members',
      'Maintenance request tracking',
      'Email support',
    ],
  },
  {
    key: 'business',
    name: 'Business',
    price: 149,
    period: 'month',
    unitCap: 100,
    teamCap: 5,
    features: [
      'Up to 100 units',
      'Up to 5 team members',
      'AI assistant ("Ask Bethy")',
      'Priority support',
    ],
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    price: 0,
    period: 'custom',
    unitCap: null,
    teamCap: null,
    features: [
      'Unlimited units',
      'Unlimited team members',
      'Dedicated account manager',
      'Custom contract & SLA',
    ],
  },
];

export async function seedPlans(planModel: Model<PlanDocument>): Promise<void> {
  for (const plan of PLAN_SEED_DATA) {
    await planModel.findOneAndUpdate(
      { key: plan.key },
      { $set: plan },
      { upsert: true, new: true },
    );
  }
}

async function run(): Promise<void> {
  const mongoUri = process.env.MONGO_URI ?? 'mongodb://localhost:27017/bethy';
  await mongoose.connect(mongoUri);
  const planModel = mongoose.model<PlanDocument>(Plan.name, PlanSchema);
  await seedPlans(planModel);
  await mongoose.disconnect();
  // eslint-disable-next-line no-console
  console.log('Seeded plans: pro, business, enterprise');
}

if (require.main === module) {
  run().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to seed plans', err);
    process.exit(1);
  });
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/billing/seed-plans.spec.ts`
Expected: PASS

- [ ] **Step 7: Add the `seed:plans` npm script to `package.json`**

```json
{
  "scripts": {
    "seed:plans": "ts-node src/modules/billing/seed-plans.ts"
  }
}
```
(Add this key alongside the existing `scripts` entries — do not replace the block.)

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json src/modules/billing/schemas/plan.schema.ts src/modules/billing/seed-plans.ts src/modules/billing/seed-plans.spec.ts
git commit -m "feat: add Plan schema and seed script for pro/business/enterprise tiers"
```

---

### Task 3.2: Subscription + Invoice schemas, core BillingService

**Files:**
- Create: `backend/src/modules/billing/schemas/subscription.schema.ts`
- Create: `backend/src/modules/billing/schemas/invoice.schema.ts`
- Create: `backend/src/modules/billing/billing.service.ts`
- Create: `backend/src/modules/billing/billing.service.spec.ts`
- Create: `backend/src/modules/billing/billing.module.ts`
- Modify: `backend/src/app.module.ts` (register `BillingModule`)

**Interfaces:**
- Consumes: `Plan` schema (Task 3.1).
- Produces: `Subscription`/`SubscriptionDocument` (`planId (ref Plan), stripeCustomerId?, stripeSubscriptionId?, status, billingCycle: 'monthly'|'yearly'`) — single-organization singleton, same find-or-create pattern as `WorkspaceService.get()` (Phase 1 Task 10). `Invoice`/`InvoiceDocument` (`stripeInvoiceId, date, amount, status, downloadUrl?`) — never created by any endpoint directly, only by the webhook handler (Task 3.4). `BillingService.listPlans(): Promise<PlanDocument[]>`, `BillingService.getOrCreateSubscription(): Promise<SubscriptionDocument>` (defaults to the `pro` plan, `status: 'inactive'`, `billingCycle: 'monthly'`).

- [ ] **Step 1: Write `subscription.schema.ts`**

```typescript
// src/modules/billing/schemas/subscription.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SubscriptionDocument = Subscription & Document;

@Schema({ timestamps: true })
export class Subscription {
  @Prop({ type: Types.ObjectId, ref: 'Plan', required: true })
  planId: Types.ObjectId;

  @Prop()
  stripeCustomerId?: string;

  @Prop()
  stripeSubscriptionId?: string;

  @Prop({ default: 'inactive' })
  status: string;

  @Prop({ type: String, enum: ['monthly', 'yearly'], default: 'monthly' })
  billingCycle: 'monthly' | 'yearly';
}

export const SubscriptionSchema = SchemaFactory.createForClass(Subscription);
```

- [ ] **Step 2: Write `invoice.schema.ts`**

```typescript
// src/modules/billing/schemas/invoice.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type InvoiceDocument = Invoice & Document;

@Schema({ timestamps: true })
export class Invoice {
  @Prop({ required: true, unique: true })
  stripeInvoiceId: string;

  @Prop({ required: true })
  date: Date;

  @Prop({ required: true })
  amount: number;

  @Prop({ required: true })
  status: string;

  @Prop()
  downloadUrl?: string;
}

export const InvoiceSchema = SchemaFactory.createForClass(Invoice);
```

- [ ] **Step 3: Write the failing test for `BillingService.listPlans` and `getOrCreateSubscription`**

```typescript
// src/modules/billing/billing.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { Plan } from './schemas/plan.schema';
import { Subscription } from './schemas/subscription.schema';
import { Invoice } from './schemas/invoice.schema';

describe('BillingService', () => {
  let service: BillingService;
  const planModel = { find: jest.fn(), findOne: jest.fn(), findById: jest.fn() };
  const subscriptionModel = { findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn() };
  const invoiceModel = { find: jest.fn(), findOneAndUpdate: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getModelToken(Plan.name), useValue: planModel },
        { provide: getModelToken(Subscription.name), useValue: subscriptionModel },
        { provide: getModelToken(Invoice.name), useValue: invoiceModel },
      ],
    }).compile();
    service = module.get(BillingService);
    jest.clearAllMocks();
  });

  it('lists all seeded plans sorted by price', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ key: 'pro' }]) });
    planModel.find.mockReturnValue({ sort });

    const result = await service.listPlans();

    expect(planModel.find).toHaveBeenCalled();
    expect(result).toEqual([{ key: 'pro' }]);
  });

  it('creates a default Pro subscription if none exists', async () => {
    subscriptionModel.findOne.mockResolvedValue(null);
    planModel.findOne.mockResolvedValue({ _id: 'plan1', key: 'pro' });
    subscriptionModel.create.mockResolvedValue({ _id: 'sub1', planId: 'plan1', status: 'inactive' });

    const result = await service.getOrCreateSubscription();

    expect(subscriptionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ planId: 'plan1', status: 'inactive', billingCycle: 'monthly' }),
    );
    expect(result.status).toBe('inactive');
  });

  it('returns the existing subscription if present', async () => {
    subscriptionModel.findOne.mockResolvedValue({ _id: 'sub1', status: 'active' });

    const result = await service.getOrCreateSubscription();

    expect(subscriptionModel.create).not.toHaveBeenCalled();
    expect(result.status).toBe('active');
  });

  it('throws NotFoundException if no plans are seeded yet', async () => {
    subscriptionModel.findOne.mockResolvedValue(null);
    planModel.findOne.mockResolvedValue(null);

    await expect(service.getOrCreateSubscription()).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/billing/billing.service.spec.ts`
Expected: FAIL with "Cannot find module './billing.service'"

- [ ] **Step 5: Implement `billing.service.ts`**

```typescript
// src/modules/billing/billing.service.ts
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Plan, PlanDocument } from './schemas/plan.schema';
import { Subscription, SubscriptionDocument } from './schemas/subscription.schema';
import { Invoice, InvoiceDocument } from './schemas/invoice.schema';

@Injectable()
export class BillingService {
  constructor(
    @InjectModel(Plan.name) private planModel: Model<PlanDocument>,
    @InjectModel(Subscription.name) private subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Invoice.name) private invoiceModel: Model<InvoiceDocument>,
  ) {}

  listPlans(): Promise<PlanDocument[]> {
    return this.planModel.find().sort({ price: 1 }).exec();
  }

  async getOrCreateSubscription(): Promise<SubscriptionDocument> {
    const existing = await this.subscriptionModel.findOne();
    if (existing) return existing;

    const defaultPlan = await this.planModel.findOne({ key: 'pro' });
    if (!defaultPlan) {
      throw new NotFoundException('No plans seeded — run `npm run seed:plans` first');
    }

    return this.subscriptionModel.create({
      planId: defaultPlan._id,
      status: 'inactive',
      billingCycle: 'monthly',
    });
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/billing/billing.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `billing.module.ts`**

```typescript
// src/modules/billing/billing.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Plan, PlanSchema } from './schemas/plan.schema';
import { Subscription, SubscriptionSchema } from './schemas/subscription.schema';
import { Invoice, InvoiceSchema } from './schemas/invoice.schema';
import { BillingService } from './billing.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Plan.name, schema: PlanSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
      { name: Invoice.name, schema: InvoiceSchema },
    ]),
  ],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
```

- [ ] **Step 8: Register `BillingModule` in `app.module.ts` imports**

- [ ] **Step 9: Commit**

```bash
git add src/modules/billing/schemas/subscription.schema.ts src/modules/billing/schemas/invoice.schema.ts src/modules/billing/billing.service.ts src/modules/billing/billing.service.spec.ts src/modules/billing/billing.module.ts src/app.module.ts
git commit -m "feat: add Subscription/Invoice schemas and core BillingService"
```

---

### Task 3.3: StripeService (Stripe SDK wrapper)

**Files:**
- Modify: `backend/src/config/configuration.ts` (add `stripe.prices` map)
- Modify: `backend/.env.example` (add Stripe price env vars)
- Create: `backend/src/modules/billing/stripe.service.ts`
- Create: `backend/src/modules/billing/stripe.service.spec.ts`
- Modify: `backend/src/modules/billing/billing.module.ts` (register `StripeService`)

**Interfaces:**
- Consumes: `ConfigService` (Phase 1 Task 1) — `stripe.secretKey`, `stripe.webhookSecret`, `stripe.prices.<planKey>.<billingCycle>`, `corsOrigin`.
- Produces: `PlanKey = 'pro'|'business'|'enterprise'`, `BillingCycle = 'monthly'|'yearly'`, `StripeService.createCheckoutSession(planKey: PlanKey, billingCycle: BillingCycle): Promise<{ url: string }>` (Stripe Checkout Session, `mode: 'subscription'`), `StripeService.constructWebhookEvent(payload: Buffer, signature: string): Stripe.Event` (verifies against `stripe.webhookSecret`).

- [ ] **Step 1: Extend `stripe.prices` in `configuration.ts`**

```typescript
// modify the existing `stripe` block in src/config/configuration.ts
stripe: {
  secretKey: process.env.STRIPE_SECRET_KEY,
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  prices: {
    pro: {
      monthly: process.env.STRIPE_PRICE_PRO_MONTHLY,
      yearly: process.env.STRIPE_PRICE_PRO_YEARLY,
    },
    business: {
      monthly: process.env.STRIPE_PRICE_BUSINESS_MONTHLY,
      yearly: process.env.STRIPE_PRICE_BUSINESS_YEARLY,
    },
    enterprise: {
      monthly: process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY,
      yearly: process.env.STRIPE_PRICE_ENTERPRISE_YEARLY,
    },
  },
},
```

- [ ] **Step 2: Add the new env vars to `.env.example`**

```
STRIPE_PRICE_PRO_MONTHLY=
STRIPE_PRICE_PRO_YEARLY=
STRIPE_PRICE_BUSINESS_MONTHLY=
STRIPE_PRICE_BUSINESS_YEARLY=
STRIPE_PRICE_ENTERPRISE_MONTHLY=
STRIPE_PRICE_ENTERPRISE_YEARLY=
```

- [ ] **Step 3: Write the failing test for `StripeService`**

```typescript
// src/modules/billing/stripe.service.spec.ts
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { StripeService } from './stripe.service';

const mockSessionsCreate = jest.fn();
const mockConstructEvent = jest.fn();

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    checkout: { sessions: { create: mockSessionsCreate } },
    webhooks: { constructEvent: mockConstructEvent },
  }));
});

describe('StripeService', () => {
  let service: StripeService;
  const configValues: Record<string, any> = {
    'stripe.secretKey': 'sk_test_x',
    'stripe.webhookSecret': 'whsec_x',
    'stripe.prices.pro.monthly': 'price_pro_monthly',
    corsOrigin: 'http://localhost:3000',
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        StripeService,
        { provide: ConfigService, useValue: { get: (key: string) => configValues[key] } },
      ],
    }).compile();
    service = module.get(StripeService);
    jest.clearAllMocks();
  });

  it('creates a subscription-mode checkout session and returns its URL', async () => {
    mockSessionsCreate.mockResolvedValue({ url: 'https://checkout.stripe.com/session/abc' });

    const result = await service.createCheckoutSession('pro', 'monthly');

    expect(mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        line_items: [{ price: 'price_pro_monthly', quantity: 1 }],
      }),
    );
    expect(result).toEqual({ url: 'https://checkout.stripe.com/session/abc' });
  });

  it('throws if no Stripe price is configured for the requested plan/cycle', async () => {
    await expect(service.createCheckoutSession('pro', 'yearly')).rejects.toThrow(
      'No Stripe price configured for pro/yearly',
    );
  });

  it('verifies a webhook signature and returns the parsed event', () => {
    const fakeEvent = { type: 'checkout.session.completed' } as Stripe.Event;
    mockConstructEvent.mockReturnValue(fakeEvent);

    const result = service.constructWebhookEvent(Buffer.from('{}'), 'sig_test');

    expect(mockConstructEvent).toHaveBeenCalledWith(Buffer.from('{}'), 'sig_test', 'whsec_x');
    expect(result).toBe(fakeEvent);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/billing/stripe.service.spec.ts`
Expected: FAIL with "Cannot find module './stripe.service'"

- [ ] **Step 5: Implement `stripe.service.ts`**

```typescript
// src/modules/billing/stripe.service.ts
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

export type PlanKey = 'pro' | 'business' | 'enterprise';
export type BillingCycle = 'monthly' | 'yearly';

@Injectable()
export class StripeService {
  private stripe: Stripe;

  constructor(private config: ConfigService) {
    this.stripe = new Stripe(this.config.get<string>('stripe.secretKey')!, {
      apiVersion: '2024-06-20' as Stripe.LatestApiVersion,
    });
  }

  private priceIdFor(planKey: PlanKey, billingCycle: BillingCycle): string {
    const priceId = this.config.get<string>(`stripe.prices.${planKey}.${billingCycle}`);
    if (!priceId) {
      throw new Error(`No Stripe price configured for ${planKey}/${billingCycle}`);
    }
    return priceId;
  }

  async createCheckoutSession(planKey: PlanKey, billingCycle: BillingCycle): Promise<{ url: string }> {
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: this.priceIdFor(planKey, billingCycle), quantity: 1 }],
      success_url: `${this.config.get<string>('corsOrigin')}/billing?checkout=success`,
      cancel_url: `${this.config.get<string>('corsOrigin')}/billing?checkout=cancelled`,
      metadata: { planKey, billingCycle },
    });
    if (!session.url) {
      throw new Error('Stripe did not return a checkout URL');
    }
    return { url: session.url };
  }

  constructWebhookEvent(payload: Buffer, signature: string): Stripe.Event {
    return this.stripe.webhooks.constructEvent(
      payload,
      signature,
      this.config.get<string>('stripe.webhookSecret')!,
    );
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/billing/stripe.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Register `StripeService` in `billing.module.ts`**

```typescript
// billing.module.ts — add to providers and exports
providers: [BillingService, StripeService],
exports: [BillingService, StripeService],
```
Add `import { StripeService } from './stripe.service';` at the top.

- [ ] **Step 8: Commit**

```bash
git add src/config/configuration.ts .env.example src/modules/billing/stripe.service.ts src/modules/billing/stripe.service.spec.ts src/modules/billing/billing.module.ts
git commit -m "feat: add StripeService wrapping Checkout Sessions and webhook verification"
```

---

### Task 3.4: Webhook handler + `main.ts` raw-body wiring

**Files:**
- Create: `backend/src/modules/billing/billing.controller.ts`
- Modify: `backend/src/modules/billing/billing.service.ts` (add `handleStripeEvent`)
- Modify: `backend/src/modules/billing/billing.service.spec.ts` (add webhook-handling tests)
- Modify: `backend/src/modules/billing/billing.module.ts` (register `BillingController`)
- Modify: `backend/src/main.ts` (raw body for `/billing/webhook` only)

**Interfaces:**
- Consumes: `StripeService.constructWebhookEvent` (Task 3.3).
- Produces: `BillingService.handleStripeEvent(event: Stripe.Event): Promise<void>` (handles `checkout.session.completed` → upserts the singleton `Subscription`; `invoice.paid` → upserts an `Invoice`; ignores other event types). `POST /billing/webhook` (`@Public()`, raw `Buffer` body, `stripe-signature` header).

- [ ] **Step 1: Write `billing.controller.ts` with only the webhook route**

```typescript
// src/modules/billing/billing.controller.ts
import { Controller, Headers, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { BillingService } from './billing.service';
import { StripeService } from './stripe.service';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private billingService: BillingService,
    private stripeService: StripeService,
  ) {}

  @Public()
  @Post('webhook')
  async handleWebhook(@Req() req: Request, @Headers('stripe-signature') signature: string) {
    const event = this.stripeService.constructWebhookEvent(req.body as Buffer, signature);
    await this.billingService.handleStripeEvent(event);
    return { received: true };
  }
}
```

- [ ] **Step 2: Write the failing tests for `BillingService.handleStripeEvent`**

```typescript
// append to billing.service.spec.ts
describe('BillingService.handleStripeEvent', () => {
  it('upserts the singleton subscription on checkout.session.completed', async () => {
    planModel.findOne.mockResolvedValue({ _id: 'plan-business', key: 'business' });

    const event = {
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: 'cus_123',
          subscription: 'sub_123',
          metadata: { planKey: 'business', billingCycle: 'yearly' },
        },
      },
    } as any;

    await service.handleStripeEvent(event);

    expect(subscriptionModel.findOneAndUpdate).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        planId: 'plan-business',
        stripeCustomerId: 'cus_123',
        stripeSubscriptionId: 'sub_123',
        status: 'active',
        billingCycle: 'yearly',
      }),
      { upsert: true, new: true },
    );
  });

  it('upserts an Invoice record on invoice.paid', async () => {
    const event = {
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_123',
          created: 1700000000,
          amount_paid: 14900,
          status: 'paid',
          hosted_invoice_url: 'https://invoice.stripe.com/in_123',
        },
      },
    } as any;

    await service.handleStripeEvent(event);

    expect(invoiceModel.findOneAndUpdate).toHaveBeenCalledWith(
      { stripeInvoiceId: 'in_123' },
      expect.objectContaining({ amount: 149, status: 'paid', downloadUrl: 'https://invoice.stripe.com/in_123' }),
      { upsert: true, new: true },
    );
  });

  it('ignores unhandled event types', async () => {
    const event = { type: 'customer.updated', data: { object: {} } } as any;
    await expect(service.handleStripeEvent(event)).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/billing/billing.service.spec.ts`
Expected: FAIL ("service.handleStripeEvent is not a function")

- [ ] **Step 4: Add `handleStripeEvent` to `billing.service.ts`**

```typescript
// additions to billing.service.ts
// add: import Stripe from 'stripe';
// add: import { PlanKey, BillingCycle } from './stripe.service';

async handleStripeEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const planKey = session.metadata?.planKey as PlanKey | undefined;
      const billingCycle = (session.metadata?.billingCycle as BillingCycle | undefined) ?? 'monthly';
      if (!planKey) return;

      const plan = await this.planModel.findOne({ key: planKey });
      if (!plan) return;

      await this.subscriptionModel.findOneAndUpdate(
        {},
        {
          planId: plan._id,
          stripeCustomerId: typeof session.customer === 'string' ? session.customer : session.customer?.id,
          stripeSubscriptionId:
            typeof session.subscription === 'string' ? session.subscription : session.subscription?.id,
          status: 'active',
          billingCycle,
        },
        { upsert: true, new: true },
      );
      break;
    }
    case 'invoice.paid': {
      const invoice = event.data.object as Stripe.Invoice;
      await this.invoiceModel.findOneAndUpdate(
        { stripeInvoiceId: invoice.id },
        {
          stripeInvoiceId: invoice.id,
          date: new Date((invoice.created ?? Math.floor(Date.now() / 1000)) * 1000),
          amount: (invoice.amount_paid ?? 0) / 100,
          status: invoice.status ?? 'paid',
          downloadUrl: invoice.hosted_invoice_url ?? undefined,
        },
        { upsert: true, new: true },
      );
      break;
    }
    default:
      break;
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/billing/billing.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Register `BillingController` in `billing.module.ts`**

```typescript
// billing.module.ts — add controllers array and import
import { BillingController } from './billing.controller';
// ...
@Module({
  imports: [ /* unchanged */ ],
  providers: [BillingService, StripeService],
  controllers: [BillingController],
  exports: [BillingService, StripeService],
})
export class BillingModule {}
```

- [ ] **Step 7: Rewrite `main.ts` so the Stripe webhook route gets the raw body, and every other route keeps JSON parsing**

Stripe's `constructWebhookEvent` needs the exact raw request bytes to verify the HMAC signature — if Nest's default JSON body-parser runs first, the body arrives already parsed and re-serializing it would break signature verification. The fix: boot Nest with `bodyParser: false`, then manually attach `express.raw()` scoped to `/billing/webhook` **before** the global `express.json()`.

```typescript
// src/main.ts (full file)
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import * as express from 'express';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(helmet());
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000', credentials: true });

  // Stripe webhook signature verification needs the raw bytes, so this route
  // must be registered — with express.raw() — before the global JSON parser below.
  app.use('/billing/webhook', express.raw({ type: 'application/json' }));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());

  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Bethy API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
```

This supersedes the partial `main.ts` edits from Phase 1 Task 1 (bootstrap) and Task 2 (registering `HttpExceptionFilter`) — both are folded into this full file.

- [ ] **Step 8: Run the full unit suite to confirm nothing else broke**

Run: `npm run test`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/modules/billing/billing.controller.ts src/modules/billing/billing.service.ts src/modules/billing/billing.service.spec.ts src/modules/billing/billing.module.ts src/main.ts
git commit -m "feat: add Stripe webhook handler and raw-body wiring for /billing/webhook"
```

---

### Task 3.5: BillingLimitsService (server-side unitCap/teamCap enforcement)

**Files:**
- Create: `backend/src/common/exceptions/plan-limit-exceeded.exception.ts`
- Create: `backend/src/common/exceptions/plan-limit-exceeded.exception.spec.ts`
- Create: `backend/src/modules/billing/billing-limits.service.ts`
- Create: `backend/src/modules/billing/billing-limits.service.spec.ts`
- Modify: `backend/src/modules/billing/billing.module.ts` (register `BillingLimitsService`, import `PropertiesModule`/`TeamModule` via `forwardRef`)

**Interfaces:**
- Consumes (assumed Phase 2 interfaces — see note at top of this phase): `PropertiesService.countUnits(): Promise<number>`, `TeamService.countActiveMembers(): Promise<number>`.
- Produces: `PlanLimitExceededException` (extends `ConflictException`, HTTP 409). `BillingLimitsService.checkUnitCap(additionalUnits: number): Promise<void>`, `checkTeamCap(additionalMembers: number): Promise<void>` — both throw `PlanLimitExceededException` if `currentUsage + additional > cap`, and both treat a `null` cap as unlimited (never throw).
- Consumed by (future): Phase 2A `PropertiesModule`'s unit-creation endpoint (must call `checkUnitCap` before persisting new units) and Phase 2B `TeamModule`'s `POST /team/invites` handler (must call `checkTeamCap(1)` before creating an invite — see the follow-up note after Step 8 below).

- [ ] **Step 1: Write the failing test for `PlanLimitExceededException`**

```typescript
// src/common/exceptions/plan-limit-exceeded.exception.spec.ts
import { HttpStatus } from '@nestjs/common';
import { PlanLimitExceededException } from './plan-limit-exceeded.exception';

describe('PlanLimitExceededException', () => {
  it('maps to HTTP 409 Conflict', () => {
    const exception = new PlanLimitExceededException('Cap exceeded');
    expect(exception.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(exception.message).toBe('Cap exceeded');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- src/common/exceptions/plan-limit-exceeded.exception.spec.ts`
Expected: FAIL with "Cannot find module './plan-limit-exceeded.exception'"

- [ ] **Step 3: Implement `plan-limit-exceeded.exception.ts`**

```typescript
// src/common/exceptions/plan-limit-exceeded.exception.ts
import { ConflictException } from '@nestjs/common';

export class PlanLimitExceededException extends ConflictException {
  constructor(message: string) {
    super(message);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- src/common/exceptions/plan-limit-exceeded.exception.spec.ts`
Expected: PASS

- [ ] **Step 5: Write the failing tests for `BillingLimitsService`**

```typescript
// src/modules/billing/billing-limits.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { BillingLimitsService } from './billing-limits.service';
import { Subscription } from './schemas/subscription.schema';
import { Plan } from './schemas/plan.schema';
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';
import { PlanLimitExceededException } from '../../common/exceptions/plan-limit-exceeded.exception';

describe('BillingLimitsService', () => {
  let service: BillingLimitsService;
  const subscriptionModel = { findOne: jest.fn() };
  const planModel = { findById: jest.fn(), findOne: jest.fn() };
  const propertiesService = { countUnits: jest.fn() };
  const teamService = { countActiveMembers: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        BillingLimitsService,
        { provide: getModelToken(Subscription.name), useValue: subscriptionModel },
        { provide: getModelToken(Plan.name), useValue: planModel },
        { provide: PropertiesService, useValue: propertiesService },
        { provide: TeamService, useValue: teamService },
      ],
    }).compile();
    service = module.get(BillingLimitsService);
    jest.clearAllMocks();
  });

  it('allows any number of units when the active plan unitCap is null (unlimited)', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({ name: 'Enterprise', unitCap: null, teamCap: null });
    propertiesService.countUnits.mockResolvedValue(500);

    await expect(service.checkUnitCap(1000)).resolves.toBeUndefined();
  });

  it('allows adding units that stay within the cap', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({ name: 'Pro', unitCap: 10, teamCap: 2 });
    propertiesService.countUnits.mockResolvedValue(8);

    await expect(service.checkUnitCap(2)).resolves.toBeUndefined();
  });

  it('throws PlanLimitExceededException when adding units would exceed the cap', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({ name: 'Pro', unitCap: 10, teamCap: 2 });
    propertiesService.countUnits.mockResolvedValue(9);

    await expect(service.checkUnitCap(2)).rejects.toThrow(PlanLimitExceededException);
  });

  it('allows any number of team members when the active plan teamCap is null (unlimited)', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({ name: 'Enterprise', unitCap: null, teamCap: null });
    teamService.countActiveMembers.mockResolvedValue(50);

    await expect(service.checkTeamCap(10)).resolves.toBeUndefined();
  });

  it('throws PlanLimitExceededException when adding team members would exceed the cap', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({ name: 'Pro', unitCap: 10, teamCap: 2 });
    teamService.countActiveMembers.mockResolvedValue(2);

    await expect(service.checkTeamCap(1)).rejects.toThrow(PlanLimitExceededException);
  });

  it('falls back to the default Pro plan caps when no subscription exists yet', async () => {
    subscriptionModel.findOne.mockResolvedValue(null);
    planModel.findOne.mockResolvedValue({ name: 'Pro', unitCap: 10, teamCap: 2 });
    propertiesService.countUnits.mockResolvedValue(10);

    await expect(service.checkUnitCap(1)).rejects.toThrow(PlanLimitExceededException);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `npm run test -- src/modules/billing/billing-limits.service.spec.ts`
Expected: FAIL with "Cannot find module './billing-limits.service'"

- [ ] **Step 7: Implement `billing-limits.service.ts`**

```typescript
// src/modules/billing/billing-limits.service.ts
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Subscription, SubscriptionDocument } from './schemas/subscription.schema';
import { Plan, PlanDocument } from './schemas/plan.schema';
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';
import { PlanLimitExceededException } from '../../common/exceptions/plan-limit-exceeded.exception';

@Injectable()
export class BillingLimitsService {
  constructor(
    @InjectModel(Subscription.name) private subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Plan.name) private planModel: Model<PlanDocument>,
    @Inject(forwardRef(() => PropertiesService)) private propertiesService: PropertiesService,
    @Inject(forwardRef(() => TeamService)) private teamService: TeamService,
  ) {}

  private async getActivePlan(): Promise<PlanDocument | null> {
    const subscription = await this.subscriptionModel.findOne();
    if (subscription) {
      return this.planModel.findById(subscription.planId);
    }
    // No subscription doc yet (fresh install, before the first checkout) —
    // still enforce the default Pro caps rather than leaving usage uncapped.
    return this.planModel.findOne({ key: 'pro' });
  }

  async checkUnitCap(additionalUnits: number): Promise<void> {
    const plan = await this.getActivePlan();
    if (!plan || plan.unitCap === null || plan.unitCap === undefined) return;

    const currentUnits = await this.propertiesService.countUnits();
    if (currentUnits + additionalUnits > plan.unitCap) {
      throw new PlanLimitExceededException(
        `Adding ${additionalUnits} unit(s) would exceed the ${plan.name} plan's cap of ${plan.unitCap} units`,
      );
    }
  }

  async checkTeamCap(additionalMembers: number): Promise<void> {
    const plan = await this.getActivePlan();
    if (!plan || plan.teamCap === null || plan.teamCap === undefined) return;

    const currentMembers = await this.teamService.countActiveMembers();
    if (currentMembers + additionalMembers > plan.teamCap) {
      throw new PlanLimitExceededException(
        `Adding ${additionalMembers} member(s) would exceed the ${plan.name} plan's cap of ${plan.teamCap} team members`,
      );
    }
  }
}
```

- [ ] **Step 8: Run test to verify it passes**

Run: `npm run test -- src/modules/billing/billing-limits.service.spec.ts`
Expected: PASS

- [ ] **Step 9: Register `BillingLimitsService` in `billing.module.ts`, importing `PropertiesModule`/`TeamModule` via `forwardRef`**

```typescript
// billing.module.ts (full file, replacing the Task 3.4 version)
import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Plan, PlanSchema } from './schemas/plan.schema';
import { Subscription, SubscriptionSchema } from './schemas/subscription.schema';
import { Invoice, InvoiceSchema } from './schemas/invoice.schema';
import { BillingService } from './billing.service';
import { StripeService } from './stripe.service';
import { BillingLimitsService } from './billing-limits.service';
import { BillingController } from './billing.controller';
import { PropertiesModule } from '../properties/properties.module';
import { TeamModule } from '../team/team.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Plan.name, schema: PlanSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
      { name: Invoice.name, schema: InvoiceSchema },
    ]),
    forwardRef(() => PropertiesModule),
    forwardRef(() => TeamModule),
  ],
  providers: [BillingService, StripeService, BillingLimitsService],
  controllers: [BillingController],
  exports: [BillingService, StripeService, BillingLimitsService],
})
export class BillingModule {}
```

`BillingLimitsService` depends on `PropertiesService`/`TeamService` to count current usage, while (per the follow-up note below) `PropertiesModule`/`TeamModule` will depend on `BillingLimitsService` to enforce caps before creating units/invites — a genuine circular module dependency, resolved on both sides with `forwardRef()`. This file won't compile until Phase 2A's `properties.module.ts` and Phase 2B's `team.module.ts` exist, same caveat as the phase-level note above.

**Follow-up for Phase 2B (`TeamModule` owner — not implemented in this Billing section since that file isn't owned here):** `TeamModule`'s `POST /team/invites` endpoint must check the team cap before creating a pending invite. Two changes are needed in that module:

```typescript
// team.module.ts — add to imports to satisfy the circular dependency
import { forwardRef } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
// ...
imports: [/* existing imports */, forwardRef(() => BillingModule)],
```

```typescript
// team.controller.ts — inject BillingLimitsService and call it before creating the invite
import { BillingLimitsService } from '../billing/billing-limits.service';
// ...
constructor(
  private teamService: TeamService,
  private billingLimitsService: BillingLimitsService,
) {}

@Post('invites')
async createInvite(@Body() dto: CreateInviteDto) {
  await this.billingLimitsService.checkTeamCap(1);
  return this.teamService.createInvite(dto);
}
```

- [ ] **Step 10: Commit**

```bash
git add src/common/exceptions/plan-limit-exceeded.exception.ts src/common/exceptions/plan-limit-exceeded.exception.spec.ts src/modules/billing/billing-limits.service.ts src/modules/billing/billing-limits.service.spec.ts src/modules/billing/billing.module.ts
git commit -m "feat: add BillingLimitsService enforcing unitCap/teamCap with null-as-unlimited"
```

---

### Task 3.6: Controller endpoints (plans/subscription/checkout/invoices), RBAC, and e2e coverage

**Files:**
- Create: `backend/src/modules/billing/dto/checkout.dto.ts`
- Modify: `backend/src/modules/billing/billing.service.ts` (add `getSubscriptionWithUsage`, `listInvoices`; constructor now also consumes `PropertiesService`/`TeamService`)
- Modify: `backend/src/modules/billing/billing.service.spec.ts` (update DI setup, add new tests)
- Modify: `backend/src/modules/billing/billing.controller.ts` (add `GET /billing/plans`, `GET /billing/subscription`, `POST /billing/checkout`, `GET /billing/invoices`)
- Create: `backend/test/billing.e2e-spec.ts`

**Interfaces:**
- Consumes: `BillingService.listPlans`/`getOrCreateSubscription` (Task 3.2), `StripeService.createCheckoutSession` (Task 3.3), assumed `PropertiesService.countUnits`/`TeamService.countActiveMembers` (see phase-level note).
- Produces: `BillingService.getSubscriptionWithUsage(): Promise<{ subscription: SubscriptionDocument; plan: PlanDocument; usage: { units: number; teamMembers: number } }>`, `BillingService.listInvoices(): Promise<InvoiceDocument[]>`. Endpoints: `GET /billing/plans` (`@Public()`), `GET /billing/subscription` (any authenticated user), `POST /billing/checkout` (`@Roles(Role.OWNER, Role.ADMIN)`, body `{ planKey, billingCycle }`, returns `{ url }`), `GET /billing/invoices` (any authenticated user).

- [ ] **Step 1: Write `checkout.dto.ts`**

```typescript
// src/modules/billing/dto/checkout.dto.ts
import { IsIn } from 'class-validator';

export class CheckoutDto {
  @IsIn(['pro', 'business', 'enterprise'])
  planKey: 'pro' | 'business' | 'enterprise';

  @IsIn(['monthly', 'yearly'])
  billingCycle: 'monthly' | 'yearly';
}
```

- [ ] **Step 2: Write the failing tests for `getSubscriptionWithUsage` and `listInvoices`, updating the test module's DI setup**

```typescript
// billing.service.spec.ts — replace the top-level mock/module setup with this version
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { Plan } from './schemas/plan.schema';
import { Subscription } from './schemas/subscription.schema';
import { Invoice } from './schemas/invoice.schema';
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';

describe('BillingService', () => {
  let service: BillingService;
  const planModel = { find: jest.fn(), findOne: jest.fn(), findById: jest.fn() };
  const subscriptionModel = { findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn() };
  const invoiceModel = { find: jest.fn(), findOneAndUpdate: jest.fn() };
  const propertiesService = { countUnits: jest.fn() };
  const teamService = { countActiveMembers: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getModelToken(Plan.name), useValue: planModel },
        { provide: getModelToken(Subscription.name), useValue: subscriptionModel },
        { provide: getModelToken(Invoice.name), useValue: invoiceModel },
        { provide: PropertiesService, useValue: propertiesService },
        { provide: TeamService, useValue: teamService },
      ],
    }).compile();
    service = module.get(BillingService);
    jest.clearAllMocks();
  });

  // ...keep every existing describe/it block from Task 3.2 and Task 3.4 as-is...

  describe('getSubscriptionWithUsage', () => {
    it('returns the active subscription, its plan, and computed usage', async () => {
      subscriptionModel.findOne.mockResolvedValue({ _id: 'sub1', planId: 'plan1', status: 'active' });
      planModel.findById.mockResolvedValue({ _id: 'plan1', key: 'pro', unitCap: 10, teamCap: 2 });
      propertiesService.countUnits.mockResolvedValue(4);
      teamService.countActiveMembers.mockResolvedValue(1);

      const result = await service.getSubscriptionWithUsage();

      expect(result.plan.key).toBe('pro');
      expect(result.usage).toEqual({ units: 4, teamMembers: 1 });
    });

    it('throws NotFoundException if the referenced plan no longer exists', async () => {
      subscriptionModel.findOne.mockResolvedValue({ _id: 'sub1', planId: 'gone', status: 'active' });
      planModel.findById.mockResolvedValue(null);

      await expect(service.getSubscriptionWithUsage()).rejects.toThrow(NotFoundException);
    });
  });

  describe('listInvoices', () => {
    it('returns invoices sorted by date descending', async () => {
      const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ stripeInvoiceId: 'in_1' }]) });
      invoiceModel.find.mockReturnValue({ sort });

      const result = await service.listInvoices();

      expect(invoiceModel.find).toHaveBeenCalled();
      expect(result).toEqual([{ stripeInvoiceId: 'in_1' }]);
    });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/billing/billing.service.spec.ts`
Expected: FAIL ("service.getSubscriptionWithUsage is not a function", plus a DI error until Step 4 updates the constructor)

- [ ] **Step 4: Extend `billing.service.ts` with `getSubscriptionWithUsage` and `listInvoices`, and the two new constructor dependencies**

```typescript
// src/modules/billing/billing.service.ts (full file, replacing the Task 3.4 version)
import { forwardRef, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import Stripe from 'stripe';
import { Plan, PlanDocument } from './schemas/plan.schema';
import { Subscription, SubscriptionDocument } from './schemas/subscription.schema';
import { Invoice, InvoiceDocument } from './schemas/invoice.schema';
import { PlanKey, BillingCycle } from './stripe.service';
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';

@Injectable()
export class BillingService {
  constructor(
    @InjectModel(Plan.name) private planModel: Model<PlanDocument>,
    @InjectModel(Subscription.name) private subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Invoice.name) private invoiceModel: Model<InvoiceDocument>,
    @Inject(forwardRef(() => PropertiesService)) private propertiesService: PropertiesService,
    @Inject(forwardRef(() => TeamService)) private teamService: TeamService,
  ) {}

  listPlans(): Promise<PlanDocument[]> {
    return this.planModel.find().sort({ price: 1 }).exec();
  }

  async getOrCreateSubscription(): Promise<SubscriptionDocument> {
    const existing = await this.subscriptionModel.findOne();
    if (existing) return existing;

    const defaultPlan = await this.planModel.findOne({ key: 'pro' });
    if (!defaultPlan) {
      throw new NotFoundException('No plans seeded — run `npm run seed:plans` first');
    }

    return this.subscriptionModel.create({
      planId: defaultPlan._id,
      status: 'inactive',
      billingCycle: 'monthly',
    });
  }

  async getSubscriptionWithUsage(): Promise<{
    subscription: SubscriptionDocument;
    plan: PlanDocument;
    usage: { units: number; teamMembers: number };
  }> {
    const subscription = await this.getOrCreateSubscription();
    const plan = await this.planModel.findById(subscription.planId);
    if (!plan) throw new NotFoundException('Active plan not found');

    const [units, teamMembers] = await Promise.all([
      this.propertiesService.countUnits(),
      this.teamService.countActiveMembers(),
    ]);

    return { subscription, plan, usage: { units, teamMembers } };
  }

  listInvoices(): Promise<InvoiceDocument[]> {
    return this.invoiceModel.find().sort({ date: -1 }).exec();
  }

  async handleStripeEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const planKey = session.metadata?.planKey as PlanKey | undefined;
        const billingCycle = (session.metadata?.billingCycle as BillingCycle | undefined) ?? 'monthly';
        if (!planKey) return;

        const plan = await this.planModel.findOne({ key: planKey });
        if (!plan) return;

        await this.subscriptionModel.findOneAndUpdate(
          {},
          {
            planId: plan._id,
            stripeCustomerId: typeof session.customer === 'string' ? session.customer : session.customer?.id,
            stripeSubscriptionId:
              typeof session.subscription === 'string' ? session.subscription : session.subscription?.id,
            status: 'active',
            billingCycle,
          },
          { upsert: true, new: true },
        );
        break;
      }
      case 'invoice.paid': {
        const invoice = event.data.object as Stripe.Invoice;
        await this.invoiceModel.findOneAndUpdate(
          { stripeInvoiceId: invoice.id },
          {
            stripeInvoiceId: invoice.id,
            date: new Date((invoice.created ?? Math.floor(Date.now() / 1000)) * 1000),
            amount: (invoice.amount_paid ?? 0) / 100,
            status: invoice.status ?? 'paid',
            downloadUrl: invoice.hosted_invoice_url ?? undefined,
          },
          { upsert: true, new: true },
        );
        break;
      }
      default:
        break;
    }
  }
}
```

The `PropertiesModule`/`TeamModule` `forwardRef` imports registered in `billing.module.ts` at Task 3.5 already cover `BillingService`'s new dependencies — no further module changes are needed here.

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/billing/billing.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Extend `billing.controller.ts` with the remaining four endpoints**

```typescript
// src/modules/billing/billing.controller.ts (full file, replacing the Task 3.4 version)
import { Body, Controller, Get, Headers, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { BillingService } from './billing.service';
import { StripeService } from './stripe.service';
import { CheckoutDto } from './dto/checkout.dto';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private billingService: BillingService,
    private stripeService: StripeService,
  ) {}

  @Public()
  @Get('plans')
  listPlans() {
    return this.billingService.listPlans();
  }

  @ApiBearerAuth()
  @Get('subscription')
  getSubscription() {
    return this.billingService.getSubscriptionWithUsage();
  }

  @ApiBearerAuth()
  @Roles(Role.OWNER, Role.ADMIN)
  @Post('checkout')
  checkout(@Body() dto: CheckoutDto) {
    return this.stripeService.createCheckoutSession(dto.planKey, dto.billingCycle);
  }

  @Public()
  @Post('webhook')
  async handleWebhook(@Req() req: Request, @Headers('stripe-signature') signature: string) {
    const event = this.stripeService.constructWebhookEvent(req.body as Buffer, signature);
    await this.billingService.handleStripeEvent(event);
    return { received: true };
  }

  @ApiBearerAuth()
  @Get('invoices')
  listInvoices() {
    return this.billingService.listInvoices();
  }
}
```

- [ ] **Step 7: Write the e2e spec, mocking the `stripe` SDK entirely (no real Stripe calls)**

```typescript
// test/billing.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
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
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let ownerToken: string;
  let memberToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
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
      name: 'Owner', email: 'owner@bethy.app', passwordHash: 'x', isEmailVerified: true,
    } as any);
    await usersService.update(owner._id.toString(), { role: Role.OWNER } as any);

    const member = await usersService.create({
      name: 'Member', email: 'member@bethy.app', passwordHash: 'x', isEmailVerified: true,
    } as any);

    ownerToken = (await authService.issueTokens(owner._id.toString(), owner.email, Role.OWNER)).accessToken;
    memberToken = (await authService.issueTokens(member._id.toString(), member.email, Role.MEMBER)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('lists the three seeded plans without authentication', async () => {
    const res = await request(app.getHttpServer()).get('/billing/plans').expect(200);
    expect(res.body.map((p: any) => p.key).sort()).toEqual(['business', 'enterprise', 'pro']);
  });

  it('returns the default Pro subscription with computed usage', async () => {
    const res = await request(app.getHttpServer())
      .get('/billing/subscription')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    expect(res.body.plan.key).toBe('pro');
    expect(res.body.usage).toEqual({ units: 3, teamMembers: 1 });
  });

  it('denies POST /billing/checkout for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/billing/checkout')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ planKey: 'business', billingCycle: 'monthly' })
      .expect(403);
  });

  it('returns a Stripe Checkout URL for an Owner role', async () => {
    mockSessionsCreate.mockResolvedValue({ url: 'https://checkout.stripe.com/session/test' });

    const res = await request(app.getHttpServer())
      .post('/billing/checkout')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planKey: 'business', billingCycle: 'monthly' })
      .expect(201);

    expect(res.body.url).toBe('https://checkout.stripe.com/session/test');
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

    expect(res.body.subscription.status).toBe('active');
    expect(res.body.plan.key).toBe('business');
  });

  it('lists invoices for an authenticated user (empty until a webhook records one)', async () => {
    const res = await request(app.getHttpServer())
      .get('/billing/invoices')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
  });
});
```

Note: this spec depends on Phase 2A's `PropertiesModule` and Phase 2B's `TeamModule` being present in `AppModule` (their services are overridden here, but the module classes must exist for `BillingModule`'s `forwardRef` imports to resolve) — expected to pass once those phases land, per the assumption stated at the top of this Phase 3 section.

- [ ] **Step 8: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/billing.e2e-spec.ts`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/modules/billing/dto/checkout.dto.ts src/modules/billing/billing.service.ts src/modules/billing/billing.service.spec.ts src/modules/billing/billing.controller.ts test/billing.e2e-spec.ts
git commit -m "feat: add billing plans/subscription/checkout/invoices endpoints with RBAC and e2e coverage"
```

---

# Phase 4: Productivity & Scheduling

Builds the generic productivity/scheduling surface: **ProjectTaskModule** (project/task/comment tracker), **CalendarModule** (AI-receptionist-booked calendar events), and **MeetingModule** (team meetings with host-based ownership). All three build on the Phase 1 common building blocks (`Role` enum, global `JwtAuthGuard`/`RolesGuard`, `@Roles()`, `@Public()`, `@CurrentUser()`, `HttpExceptionFilter`) — every route is protected by default, so a task only adds `@Roles(...)` where access must be *narrower* than "any authenticated user."

Per `context.md` §4.5, ProjectTaskModule is a generic productivity tool with no domain-sensitive data, so none of its endpoints declare `@Roles()` — any logged-in user (Member and above) may use it fully. CalendarModule and MeetingModule are detailed per-task below.

`CalendarEvent.propertyId` references `Property`, owned by `PropertiesModule` (Phase 2A, a parallel sibling task). This phase treats `Property` as an assumed existing Mongoose model registered under the name `'Property'` — it is referenced via `Types.ObjectId`/`ref: 'Property'` but never redefined here.

---

### Task 4.1: ProjectTaskModule — Project schema & CRUD

**Files:**
- Create: `backend/src/modules/project-task/schemas/project.schema.ts`
- Create: `backend/src/modules/project-task/dto/create-project.dto.ts`
- Create: `backend/src/modules/project-task/dto/update-project.dto.ts`
- Create: `backend/src/modules/project-task/project.service.ts`
- Create: `backend/src/modules/project-task/project.service.spec.ts`
- Create: `backend/src/modules/project-task/project.controller.ts`
- Create: `backend/src/modules/project-task/project-task.module.ts`
- Modify: `backend/src/app.module.ts` (register `ProjectTaskModule`)
- Create: `backend/test/project-task.e2e-spec.ts`

**Interfaces:**
- Consumes: `User` schema (Phase 1 Task 3) for `memberIds` refs; global `JwtAuthGuard` (Phase 1 Task 8).
- Produces: `ProjectService.findAll(): Promise<ProjectDocument[]>`, `findById(id): Promise<ProjectDocument>` (throws `NotFoundException`), `create(dto): Promise<ProjectDocument>`, `update(id, dto): Promise<ProjectDocument>`, `remove(id): Promise<void>`. Endpoints: `GET /projects`, `GET /projects/:id`, `POST /projects`, `PATCH /projects/:id`, `DELETE /projects/:id` — no `@Roles()`, any authenticated user.
- Consumed by: Task 4.2 (nested task endpoints reuse `ProjectService.findById` to validate the parent project exists) and Task 4.3 (nested comment endpoints, same reuse).

- [ ] **Step 1: Write `schemas/project.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ProjectDocument = Project & Document;

export type ProjectCategory = 'Design System' | 'Web' | 'Backend' | 'Product' | 'Data';
export type ProjectStatus = 'Not Started' | 'In Progress' | 'Review' | 'Completed' | 'Overdue';
export type ProjectPriority = 'Low' | 'Medium' | 'High';

@Schema({ timestamps: true })
export class Project {
  @Prop({ required: true })
  name: string;

  @Prop({ type: String, enum: ['Design System', 'Web', 'Backend', 'Product', 'Data'], required: true })
  category: ProjectCategory;

  @Prop({ required: true })
  description: string;

  @Prop({
    type: String,
    enum: ['Not Started', 'In Progress', 'Review', 'Completed', 'Overdue'],
    default: 'Not Started',
  })
  status: ProjectStatus;

  @Prop({ type: String, enum: ['Low', 'Medium', 'High'], default: 'Medium' })
  priority: ProjectPriority;

  @Prop({ required: true })
  dueDate: Date;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'User' }], default: [] })
  memberIds: Types.ObjectId[];
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
```

- [ ] **Step 2: Write `dto/create-project.dto.ts` and `dto/update-project.dto.ts`**

```typescript
// dto/create-project.dto.ts
import { ArrayUnique, IsArray, IsDateString, IsIn, IsMongoId, IsOptional, IsString } from 'class-validator';

const CATEGORIES = ['Design System', 'Web', 'Backend', 'Product', 'Data'] as const;
const STATUSES = ['Not Started', 'In Progress', 'Review', 'Completed', 'Overdue'] as const;
const PRIORITIES = ['Low', 'Medium', 'High'] as const;

export class CreateProjectDto {
  @IsString() name: string;
  @IsIn(CATEGORIES) category: (typeof CATEGORIES)[number];
  @IsString() description: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  @IsIn(PRIORITIES) priority: (typeof PRIORITIES)[number];
  @IsDateString() dueDate: string;
  @IsOptional() @IsArray() @ArrayUnique() @IsMongoId({ each: true }) memberIds?: string[];
}
```

```typescript
// dto/update-project.dto.ts
import { PartialType } from '@nestjs/mapped-types';
import { CreateProjectDto } from './create-project.dto';

export class UpdateProjectDto extends PartialType(CreateProjectDto) {}
```

- [ ] **Step 3: Write the failing test for `ProjectService`**

```typescript
// project.service.spec.ts
import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { ProjectService } from './project.service';
import { Project } from './schemas/project.schema';

describe('ProjectService', () => {
  let service: ProjectService;
  const mockModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [ProjectService, { provide: getModelToken(Project.name), useValue: mockModel }],
    }).compile();
    service = module.get(ProjectService);
    jest.clearAllMocks();
  });

  it('lists all projects sorted by newest first', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ name: 'Bethy Web' }]) });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAll();
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result).toEqual([{ name: 'Bethy Web' }]);
  });

  it('throws NotFoundException when a project id does not exist', async () => {
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.findById('missing-id')).rejects.toThrow(NotFoundException);
  });

  it('creates a project with the given fields', async () => {
    mockModel.create.mockResolvedValue({ name: 'Bethy Web', category: 'Web' });
    const result = await service.create({
      name: 'Bethy Web', category: 'Web', description: 'Rebuild', priority: 'High', dueDate: '2026-09-01',
    } as any);
    expect(mockModel.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bethy Web' }));
    expect(result.name).toBe('Bethy Web');
  });

  it('updates a project and returns the new document', async () => {
    mockModel.findByIdAndUpdate.mockReturnValue({ exec: jest.fn().mockResolvedValue({ name: 'Renamed' }) });
    const result = await service.update('1', { name: 'Renamed' } as any);
    expect(mockModel.findByIdAndUpdate).toHaveBeenCalledWith('1', { name: 'Renamed' }, { new: true });
    expect(result.name).toBe('Renamed');
  });

  it('throws NotFoundException when removing a missing project', async () => {
    mockModel.findByIdAndDelete.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.remove('missing-id')).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/project-task/project.service.spec.ts`
Expected: FAIL with "Cannot find module './project.service'"

- [ ] **Step 5: Implement `project.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Project, ProjectDocument } from './schemas/project.schema';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

@Injectable()
export class ProjectService {
  constructor(@InjectModel(Project.name) private projectModel: Model<ProjectDocument>) {}

  findAll(): Promise<ProjectDocument[]> {
    return this.projectModel.find().sort({ createdAt: -1 }).exec();
  }

  async findById(id: string): Promise<ProjectDocument> {
    const project = await this.projectModel.findById(id).exec();
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  create(dto: CreateProjectDto): Promise<ProjectDocument> {
    return this.projectModel.create(dto);
  }

  async update(id: string, dto: UpdateProjectDto): Promise<ProjectDocument> {
    const project = await this.projectModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.projectModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException('Project not found');
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/project-task/project.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `project.controller.ts`**

```typescript
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ProjectService } from './project.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectController {
  constructor(private projectService: ProjectService) {}

  @Get()
  findAll() {
    return this.projectService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.projectService.findById(id);
  }

  @Post()
  create(@Body() dto: CreateProjectDto) {
    return this.projectService.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateProjectDto) {
    return this.projectService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.projectService.remove(id);
  }
}
```

- [ ] **Step 8: Write `project-task.module.ts` and register it in `app.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Project, ProjectSchema } from './schemas/project.schema';
import { ProjectService } from './project.service';
import { ProjectController } from './project.controller';

@Module({
  imports: [MongooseModule.forFeature([{ name: Project.name, schema: ProjectSchema }])],
  providers: [ProjectService],
  controllers: [ProjectController],
})
export class ProjectTaskModule {}
```

Add `ProjectTaskModule` to the `imports` array in `backend/src/app.module.ts`.

- [ ] **Step 9: Write `test/project-task.e2e-spec.ts` covering the CRUD happy path and an unauthenticated-request rejection**

```typescript
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';

describe('ProjectTaskModule (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let memberToken: string;
  let projectId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);
    const member = await usersService.create({
      name: 'Grace Hopper', email: 'grace@bethy.app', isEmailVerified: true,
    } as any);
    memberToken = (await authService.issueTokens(member._id.toString(), member.email, member.role)).accessToken;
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
      .send({ name: 'Bethy Web', category: 'Web', description: 'Rebuild marketing site', priority: 'High', dueDate: '2026-09-01T00:00:00.000Z' })
      .expect(201);
    projectId = createRes.body._id;
    expect(createRes.body.status).toBe('Not Started');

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
    expect(updateRes.body.status).toBe('In Progress');

    await request(app.getHttpServer())
      .delete(`/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(404);
  });
});
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/project-task.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/project-task src/app.module.ts test/project-task.e2e-spec.ts
git commit -m "feat: add Project schema and CRUD endpoints for ProjectTaskModule"
```

---

### Task 4.2: ProjectTaskModule — nested Task endpoints

**Files:**
- Create: `backend/src/modules/project-task/schemas/task.schema.ts`
- Create: `backend/src/modules/project-task/dto/create-task.dto.ts`
- Create: `backend/src/modules/project-task/dto/update-task.dto.ts`
- Create: `backend/src/modules/project-task/task.service.ts`
- Create: `backend/src/modules/project-task/task.service.spec.ts`
- Modify: `backend/src/modules/project-task/project.controller.ts` (add nested task routes)
- Modify: `backend/src/modules/project-task/project-task.module.ts` (register `Task` schema + `TaskService`)
- Modify: `backend/test/project-task.e2e-spec.ts` (add nested task coverage)

**Interfaces:**
- Consumes: `ProjectService.findById(id)` (Task 4.1) — used to 404 before creating a task under a non-existent project.
- Produces: `TaskService.findAllForProject(projectId): Promise<TaskDocument[]>`, `create(projectId, dto): Promise<TaskDocument>`, `update(projectId, taskId, dto): Promise<TaskDocument>` (throws `NotFoundException` if the task isn't found under that project), `remove(projectId, taskId): Promise<void>`. Endpoints: `GET /projects/:id/tasks`, `POST /projects/:id/tasks`, `PATCH /projects/:id/tasks/:taskId`, `DELETE /projects/:id/tasks/:taskId` — no `@Roles()`.

- [ ] **Step 1: Write `schemas/task.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type TaskDocument = Task & Document;

@Schema({ timestamps: true })
export class Task {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId: Types.ObjectId;

  @Prop({ required: true })
  text: string;

  @Prop({ default: false })
  done: boolean;
}

export const TaskSchema = SchemaFactory.createForClass(Task);
```

- [ ] **Step 2: Write `dto/create-task.dto.ts` and `dto/update-task.dto.ts`**

```typescript
// dto/create-task.dto.ts
import { IsString } from 'class-validator';

export class CreateTaskDto {
  @IsString() text: string;
}
```

```typescript
// dto/update-task.dto.ts
import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateTaskDto {
  @IsOptional() @IsString() text?: string;
  @IsOptional() @IsBoolean() done?: boolean;
}
```

- [ ] **Step 3: Write the failing test for `TaskService`**

```typescript
// task.service.spec.ts
import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { TaskService } from './task.service';
import { Task } from './schemas/task.schema';

describe('TaskService', () => {
  let service: TaskService;
  const mockModel = {
    find: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOneAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [TaskService, { provide: getModelToken(Task.name), useValue: mockModel }],
    }).compile();
    service = module.get(TaskService);
    jest.clearAllMocks();
  });

  it('lists tasks scoped to a project', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ text: 'Wire up CI' }]) });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAllForProject('p1');
    expect(mockModel.find).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(result).toEqual([{ text: 'Wire up CI' }]);
  });

  it('creates a task under the given project', async () => {
    mockModel.create.mockResolvedValue({ text: 'Wire up CI', projectId: 'p1', done: false });
    const result = await service.create('p1', { text: 'Wire up CI' });
    expect(mockModel.create).toHaveBeenCalledWith({ text: 'Wire up CI', projectId: 'p1' });
    expect(result.done).toBe(false);
  });

  it('toggles done on an existing task scoped to its project', async () => {
    mockModel.findOneAndUpdate.mockReturnValue({ exec: jest.fn().mockResolvedValue({ done: true }) });
    const result = await service.update('p1', 't1', { done: true });
    expect(mockModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 't1', projectId: 'p1' }, { done: true }, { new: true },
    );
    expect(result.done).toBe(true);
  });

  it('throws NotFoundException when updating a task not in that project', async () => {
    mockModel.findOneAndUpdate.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.update('p1', 'wrong-task', { done: true })).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when removing a missing task', async () => {
    mockModel.findOneAndDelete.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.remove('p1', 'missing-task')).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/project-task/task.service.spec.ts`
Expected: FAIL with "Cannot find module './task.service'"

- [ ] **Step 5: Implement `task.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Task, TaskDocument } from './schemas/task.schema';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

@Injectable()
export class TaskService {
  constructor(@InjectModel(Task.name) private taskModel: Model<TaskDocument>) {}

  findAllForProject(projectId: string): Promise<TaskDocument[]> {
    return this.taskModel.find({ projectId }).sort({ createdAt: 1 }).exec();
  }

  create(projectId: string, dto: CreateTaskDto): Promise<TaskDocument> {
    return this.taskModel.create({ ...dto, projectId });
  }

  async update(projectId: string, taskId: string, dto: UpdateTaskDto): Promise<TaskDocument> {
    const task = await this.taskModel
      .findOneAndUpdate({ _id: taskId, projectId }, dto, { new: true })
      .exec();
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  async remove(projectId: string, taskId: string): Promise<void> {
    const deleted = await this.taskModel.findOneAndDelete({ _id: taskId, projectId }).exec();
    if (!deleted) throw new NotFoundException('Task not found');
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/project-task/task.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Add nested task routes to `project.controller.ts`**

```typescript
// project.controller.ts — full file after this step
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ProjectService } from './project.service';
import { TaskService } from './task.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectController {
  constructor(private projectService: ProjectService, private taskService: TaskService) {}

  @Get()
  findAll() {
    return this.projectService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.projectService.findById(id);
  }

  @Post()
  create(@Body() dto: CreateProjectDto) {
    return this.projectService.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateProjectDto) {
    return this.projectService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.projectService.remove(id);
  }

  @Get(':id/tasks')
  findTasks(@Param('id') id: string) {
    return this.taskService.findAllForProject(id);
  }

  @Post(':id/tasks')
  async addTask(@Param('id') id: string, @Body() dto: CreateTaskDto) {
    await this.projectService.findById(id);
    return this.taskService.create(id, dto);
  }

  @Patch(':id/tasks/:taskId')
  updateTask(@Param('id') id: string, @Param('taskId') taskId: string, @Body() dto: UpdateTaskDto) {
    return this.taskService.update(id, taskId, dto);
  }

  @Delete(':id/tasks/:taskId')
  removeTask(@Param('id') id: string, @Param('taskId') taskId: string) {
    return this.taskService.remove(id, taskId);
  }
}
```

- [ ] **Step 8: Register `Task` schema and `TaskService` in `project-task.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Project, ProjectSchema } from './schemas/project.schema';
import { Task, TaskSchema } from './schemas/task.schema';
import { ProjectService } from './project.service';
import { TaskService } from './task.service';
import { ProjectController } from './project.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Task.name, schema: TaskSchema },
    ]),
  ],
  providers: [ProjectService, TaskService],
  controllers: [ProjectController],
})
export class ProjectTaskModule {}
```

- [ ] **Step 9: Extend `test/project-task.e2e-spec.ts` with nested task coverage**

```typescript
// append inside the existing describe block, as its own `it`
it('manages tasks nested under a project', async () => {
  const projectRes = await request(app.getHttpServer())
    .post('/projects')
    .set('Authorization', `Bearer ${memberToken}`)
    .send({ name: 'Bethy Mobile', category: 'Product', description: 'App v2', priority: 'Medium', dueDate: '2026-10-01T00:00:00.000Z' })
    .expect(201);
  const nestedProjectId = projectRes.body._id;

  const taskRes = await request(app.getHttpServer())
    .post(`/projects/${nestedProjectId}/tasks`)
    .set('Authorization', `Bearer ${memberToken}`)
    .send({ text: 'Draft onboarding flow' })
    .expect(201);
  expect(taskRes.body.done).toBe(false);
  const taskId = taskRes.body._id;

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
  expect(toggleRes.body.done).toBe(true);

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
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/project-task.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/project-task test/project-task.e2e-spec.ts
git commit -m "feat: add nested task endpoints to ProjectTaskModule"
```

---

### Task 4.3: ProjectTaskModule — nested ProjectComment endpoints

**Files:**
- Create: `backend/src/modules/project-task/schemas/project-comment.schema.ts`
- Create: `backend/src/modules/project-task/dto/create-comment.dto.ts`
- Create: `backend/src/modules/project-task/project-comment.service.ts`
- Create: `backend/src/modules/project-task/project-comment.service.spec.ts`
- Modify: `backend/src/modules/project-task/project.controller.ts` (add nested comment routes)
- Modify: `backend/src/modules/project-task/project-task.module.ts` (register `ProjectComment` schema + `ProjectCommentService`)
- Modify: `backend/test/project-task.e2e-spec.ts` (add nested comment coverage)

**Interfaces:**
- Consumes: `ProjectService.findById(id)` (Task 4.1); `@CurrentUser()` (Phase 1 Task 2/8) — the comment's `authorId` is always the caller, never client-supplied.
- Produces: `ProjectCommentService.findAllForProject(projectId): Promise<ProjectCommentDocument[]>`, `create(projectId, authorId, dto): Promise<ProjectCommentDocument>`. Endpoints: `GET /projects/:id/comments`, `POST /projects/:id/comments` — no `@Roles()`.

- [ ] **Step 1: Write `schemas/project-comment.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ProjectCommentDocument = ProjectComment & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class ProjectComment {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  authorId: Types.ObjectId;

  @Prop({ required: true })
  text: string;
}

export const ProjectCommentSchema = SchemaFactory.createForClass(ProjectComment);
```

- [ ] **Step 2: Write `dto/create-comment.dto.ts`**

```typescript
import { IsString } from 'class-validator';

export class CreateCommentDto {
  @IsString() text: string;
}
```

- [ ] **Step 3: Write the failing test for `ProjectCommentService`**

```typescript
// project-comment.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ProjectCommentService } from './project-comment.service';
import { ProjectComment } from './schemas/project-comment.schema';

describe('ProjectCommentService', () => {
  let service: ProjectCommentService;
  const mockModel = { find: jest.fn(), create: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [ProjectCommentService, { provide: getModelToken(ProjectComment.name), useValue: mockModel }],
    }).compile();
    service = module.get(ProjectCommentService);
    jest.clearAllMocks();
  });

  it('lists comments scoped to a project, oldest first', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ text: 'Looks good' }]) });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAllForProject('p1');
    expect(mockModel.find).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(result).toEqual([{ text: 'Looks good' }]);
  });

  it('creates a comment with the calling user as author', async () => {
    mockModel.create.mockResolvedValue({ text: 'Looks good', projectId: 'p1', authorId: 'u1' });
    const result = await service.create('p1', 'u1', { text: 'Looks good' });
    expect(mockModel.create).toHaveBeenCalledWith({ text: 'Looks good', projectId: 'p1', authorId: 'u1' });
    expect(result.authorId).toBe('u1');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/project-task/project-comment.service.spec.ts`
Expected: FAIL with "Cannot find module './project-comment.service'"

- [ ] **Step 5: Implement `project-comment.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ProjectComment, ProjectCommentDocument } from './schemas/project-comment.schema';
import { CreateCommentDto } from './dto/create-comment.dto';

@Injectable()
export class ProjectCommentService {
  constructor(
    @InjectModel(ProjectComment.name) private commentModel: Model<ProjectCommentDocument>,
  ) {}

  findAllForProject(projectId: string): Promise<ProjectCommentDocument[]> {
    return this.commentModel.find({ projectId }).sort({ createdAt: 1 }).exec();
  }

  create(projectId: string, authorId: string, dto: CreateCommentDto): Promise<ProjectCommentDocument> {
    return this.commentModel.create({ ...dto, projectId, authorId });
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/project-task/project-comment.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Add nested comment routes to `project.controller.ts`**

```typescript
// additions to project.controller.ts
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ProjectCommentService } from './project-comment.service';
import { CreateCommentDto } from './dto/create-comment.dto';

// constructor becomes:
constructor(
  private projectService: ProjectService,
  private taskService: TaskService,
  private commentService: ProjectCommentService,
) {}

@Get(':id/comments')
findComments(@Param('id') id: string) {
  return this.commentService.findAllForProject(id);
}

@Post(':id/comments')
async addComment(
  @Param('id') id: string,
  @CurrentUser() user: AuthenticatedUser,
  @Body() dto: CreateCommentDto,
) {
  await this.projectService.findById(id);
  return this.commentService.create(id, user.userId, dto);
}
```

- [ ] **Step 8: Register `ProjectComment` schema and `ProjectCommentService` in `project-task.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Project, ProjectSchema } from './schemas/project.schema';
import { Task, TaskSchema } from './schemas/task.schema';
import { ProjectComment, ProjectCommentSchema } from './schemas/project-comment.schema';
import { ProjectService } from './project.service';
import { TaskService } from './task.service';
import { ProjectCommentService } from './project-comment.service';
import { ProjectController } from './project.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Task.name, schema: TaskSchema },
      { name: ProjectComment.name, schema: ProjectCommentSchema },
    ]),
  ],
  providers: [ProjectService, TaskService, ProjectCommentService],
  controllers: [ProjectController],
})
export class ProjectTaskModule {}
```

- [ ] **Step 9: Extend `test/project-task.e2e-spec.ts` with nested comment coverage**

```typescript
// append inside the existing describe block, as its own `it`
it('adds and lists comments nested under a project, authored by the caller', async () => {
  const projectRes = await request(app.getHttpServer())
    .post('/projects')
    .set('Authorization', `Bearer ${memberToken}`)
    .send({ name: 'Bethy Data', category: 'Data', description: 'Warehouse', priority: 'Low', dueDate: '2026-11-01T00:00:00.000Z' })
    .expect(201);
  const nestedProjectId = projectRes.body._id;

  const commentRes = await request(app.getHttpServer())
    .post(`/projects/${nestedProjectId}/comments`)
    .set('Authorization', `Bearer ${memberToken}`)
    .send({ text: 'Kicking this off' })
    .expect(201);
  expect(commentRes.body.text).toBe('Kicking this off');
  expect(commentRes.body.authorId).toBeDefined();

  const listRes = await request(app.getHttpServer())
    .get(`/projects/${nestedProjectId}/comments`)
    .set('Authorization', `Bearer ${memberToken}`)
    .expect(200);
  expect(listRes.body).toHaveLength(1);
  expect(listRes.body[0].text).toBe('Kicking this off');
});
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/project-task.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/project-task test/project-task.e2e-spec.ts
git commit -m "feat: add nested project comment endpoints to ProjectTaskModule"
```

---

### Task 4.4: CalendarModule — CalendarEvent schema & CRUD with RBAC

**Files:**
- Create: `backend/src/modules/calendar/schemas/calendar-event.schema.ts`
- Create: `backend/src/modules/calendar/dto/create-calendar-event.dto.ts`
- Create: `backend/src/modules/calendar/dto/update-calendar-event.dto.ts`
- Create: `backend/src/modules/calendar/calendar.service.ts`
- Create: `backend/src/modules/calendar/calendar.service.spec.ts`
- Create: `backend/src/modules/calendar/calendar.controller.ts`
- Create: `backend/src/modules/calendar/calendar.module.ts`
- Modify: `backend/src/app.module.ts` (register `CalendarModule`)
- Create: `backend/test/calendar.e2e-spec.ts`

**Interfaces:**
- Consumes: `Property` (assumed existing ref, `PropertiesModule` — Phase 2A parallel task) for `CalendarEvent.propertyId`; `Role` enum, `@Roles()` (Phase 1 Task 2).
- Produces: `CalendarService.findAll(): Promise<CalendarEventDocument[]>`, `findById(id): Promise<CalendarEventDocument>`, `create(dto): Promise<CalendarEventDocument>`, `update(id, dto): Promise<CalendarEventDocument>`, `remove(id): Promise<void>`. Endpoints: `GET /calendar-events`, `GET /calendar-events/:id` (any authenticated user), `POST /calendar-events`, `PATCH /calendar-events/:id`, `DELETE /calendar-events/:id` (`@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)`).
- Consumed by: Task 4.5 (date-range filtering extends `findAll`).

- [ ] **Step 1: Write `schemas/calendar-event.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type CalendarEventDocument = CalendarEvent & Document;

@Schema({ timestamps: true })
export class CalendarEvent {
  @Prop({ required: true })
  title: string;

  @Prop()
  description?: string;

  // Real ISO datetime (Date), not the old frontend's day-of-month-only integer —
  // see Step 2's DTO for the validation that enforces this at the API boundary.
  @Prop({ required: true })
  date: Date;

  @Prop({ required: true })
  startTime: string;

  @Prop({ required: true })
  endTime: string;

  @Prop({ required: true })
  type: string;

  @Prop({ required: true })
  location: string;

  @Prop({ type: Types.ObjectId, ref: 'Property' })
  propertyId?: Types.ObjectId;

  @Prop({ type: [String], default: [] })
  attendees: string[];

  @Prop({ type: [{ speaker: String, text: String }], default: [] })
  transcript?: { speaker: string; text: string }[];
}

export const CalendarEventSchema = SchemaFactory.createForClass(CalendarEvent);
```

- [ ] **Step 2: Write `dto/create-calendar-event.dto.ts` and `dto/update-calendar-event.dto.ts`**

```typescript
// dto/create-calendar-event.dto.ts
import { ArrayUnique, IsArray, IsDateString, IsMongoId, IsOptional, IsString } from 'class-validator';

export class CreateCalendarEventDto {
  @IsString() title: string;
  @IsOptional() @IsString() description?: string;

  // IsDateString requires a full ISO 8601 date(-time) string, e.g. "2026-09-01T14:00:00.000Z".
  // This is the fix for the old frontend, which stored only a bare day-of-month integer with
  // no real month/year — a plain number now fails validation instead of silently corrupting data.
  @IsDateString() date: string;

  @IsString() startTime: string;
  @IsString() endTime: string;
  @IsString() type: string;
  @IsString() location: string;
  @IsOptional() @IsMongoId() propertyId?: string;
  @IsOptional() @IsArray() @ArrayUnique() @IsString({ each: true }) attendees?: string[];
}
```

```typescript
// dto/update-calendar-event.dto.ts
import { PartialType } from '@nestjs/mapped-types';
import { CreateCalendarEventDto } from './create-calendar-event.dto';

export class UpdateCalendarEventDto extends PartialType(CreateCalendarEventDto) {}
```

- [ ] **Step 3: Write the failing test for `CalendarService`**

```typescript
// calendar.service.spec.ts
import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { CalendarService } from './calendar.service';
import { CalendarEvent } from './schemas/calendar-event.schema';

describe('CalendarService', () => {
  let service: CalendarService;
  const mockModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [CalendarService, { provide: getModelToken(CalendarEvent.name), useValue: mockModel }],
    }).compile();
    service = module.get(CalendarService);
    jest.clearAllMocks();
  });

  it('lists all events sorted by date', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ title: 'Viewing' }]) });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAll();
    expect(mockModel.find).toHaveBeenCalledWith({});
    expect(sort).toHaveBeenCalledWith({ date: 1 });
    expect(result).toEqual([{ title: 'Viewing' }]);
  });

  it('throws NotFoundException for a missing event id', async () => {
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.findById('missing-id')).rejects.toThrow(NotFoundException);
  });

  it('creates a calendar event', async () => {
    mockModel.create.mockResolvedValue({ title: 'Viewing', date: new Date('2026-09-01') });
    const result = await service.create({
      title: 'Viewing', date: '2026-09-01T10:00:00.000Z', startTime: '10:00', endTime: '10:30',
      type: 'Viewing', location: '12 Baker Street',
    } as any);
    expect(mockModel.create).toHaveBeenCalled();
    expect(result.title).toBe('Viewing');
  });

  it('throws NotFoundException when removing a missing event', async () => {
    mockModel.findByIdAndDelete.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.remove('missing-id')).rejects.toThrow(NotFoundException);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/calendar/calendar.service.spec.ts`
Expected: FAIL with "Cannot find module './calendar.service'"

- [ ] **Step 5: Implement `calendar.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import { CalendarEvent, CalendarEventDocument } from './schemas/calendar-event.schema';
import { CreateCalendarEventDto } from './dto/create-calendar-event.dto';
import { UpdateCalendarEventDto } from './dto/update-calendar-event.dto';

@Injectable()
export class CalendarService {
  constructor(
    @InjectModel(CalendarEvent.name) private calendarEventModel: Model<CalendarEventDocument>,
  ) {}

  findAll(filter: FilterQuery<CalendarEventDocument> = {}): Promise<CalendarEventDocument[]> {
    return this.calendarEventModel.find(filter).sort({ date: 1 }).exec();
  }

  async findById(id: string): Promise<CalendarEventDocument> {
    const event = await this.calendarEventModel.findById(id).exec();
    if (!event) throw new NotFoundException('Calendar event not found');
    return event;
  }

  create(dto: CreateCalendarEventDto): Promise<CalendarEventDocument> {
    return this.calendarEventModel.create(dto);
  }

  async update(id: string, dto: UpdateCalendarEventDto): Promise<CalendarEventDocument> {
    const event = await this.calendarEventModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!event) throw new NotFoundException('Calendar event not found');
    return event;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.calendarEventModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException('Calendar event not found');
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/calendar/calendar.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `calendar.controller.ts`**

```typescript
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CalendarService } from './calendar.service';
import { CreateCalendarEventDto } from './dto/create-calendar-event.dto';
import { UpdateCalendarEventDto } from './dto/update-calendar-event.dto';

@ApiTags('calendar')
@ApiBearerAuth()
@Controller('calendar-events')
export class CalendarController {
  constructor(private calendarService: CalendarService) {}

  @Get()
  findAll() {
    return this.calendarService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.calendarService.findById(id);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post()
  create(@Body() dto: CreateCalendarEventDto) {
    return this.calendarService.create(dto);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCalendarEventDto) {
    return this.calendarService.update(id, dto);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.calendarService.remove(id);
  }
}
```

- [ ] **Step 8: Write `calendar.module.ts` and register it in `app.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CalendarEvent, CalendarEventSchema } from './schemas/calendar-event.schema';
import { CalendarService } from './calendar.service';
import { CalendarController } from './calendar.controller';

@Module({
  imports: [MongooseModule.forFeature([{ name: CalendarEvent.name, schema: CalendarEventSchema }])],
  providers: [CalendarService],
  controllers: [CalendarController],
})
export class CalendarModule {}
```

Add `CalendarModule` to the `imports` array in `backend/src/app.module.ts`.

- [ ] **Step 9: Write `test/calendar.e2e-spec.ts` covering the CRUD happy path and an RBAC-denied case**

```typescript
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';

describe('CalendarModule (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let memberToken: string;
  let managerToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const member = await usersService.create({
      name: 'Rosalind Franklin', email: 'rosalind@bethy.app', isEmailVerified: true,
    } as any);
    memberToken = (await authService.issueTokens(member._id.toString(), member.email, member.role)).accessToken;

    const manager = await usersService.create({
      name: 'Ada King', email: 'ada.king@bethy.app', isEmailVerified: true, role: Role.MANAGER,
    } as any);
    managerToken = (await authService.issueTokens(manager._id.toString(), manager.email, manager.role)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('denies POST /calendar-events for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/calendar-events')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Flat viewing', date: '2026-09-01T10:00:00.000Z', startTime: '10:00', endTime: '10:30', type: 'Viewing', location: '12 Baker Street' })
      .expect(403);
  });

  it('runs the full calendar event CRUD happy path for a Manager', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/calendar-events')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ title: 'Flat viewing', date: '2026-09-01T10:00:00.000Z', startTime: '10:00', endTime: '10:30', type: 'Viewing', location: '12 Baker Street' })
      .expect(201);
    const eventId = createRes.body._id;

    await request(app.getHttpServer())
      .get('/calendar-events')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    const updateRes = await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ location: '14 Baker Street' })
      .expect(200);
    expect(updateRes.body.location).toBe('14 Baker Street');

    await request(app.getHttpServer())
      .delete(`/calendar-events/${eventId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
  });
});
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/calendar.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/calendar src/app.module.ts test/calendar.e2e-spec.ts
git commit -m "feat: add CalendarModule with CalendarEvent CRUD and RBAC"
```

---

### Task 4.5: CalendarModule — date-range filtering

**Files:**
- Create: `backend/src/modules/calendar/dto/list-calendar-events.dto.ts`
- Modify: `backend/src/modules/calendar/calendar.service.ts` (`findAll` accepts a `{ from?, to? }` filter)
- Modify: `backend/src/modules/calendar/calendar.service.spec.ts` (add filtering tests)
- Modify: `backend/src/modules/calendar/calendar.controller.ts` (`GET /calendar-events` accepts `from`/`to` query params)
- Modify: `backend/test/calendar.e2e-spec.ts` (add date-range coverage)

**Interfaces:**
- Consumes: `CalendarService.findAll` (Task 4.4).
- Produces: `CalendarService.findAllInRange({ from?, to? }): Promise<CalendarEventDocument[]>` — inclusive `$gte`/`$lte` on `date`. Endpoint: `GET /calendar-events?from=<ISO>&to=<ISO>` (both optional; omitting both returns everything, matching Task 4.4's behavior).

- [ ] **Step 1: Write `dto/list-calendar-events.dto.ts`**

```typescript
import { IsDateString, IsOptional } from 'class-validator';

export class ListCalendarEventsDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}
```

- [ ] **Step 2: Write the failing test for date-range filtering**

```typescript
// append to calendar.service.spec.ts
describe('CalendarService date-range filtering', () => {
  it('builds a $gte/$lte range query when both from and to are given', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({ from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T23:59:59.000Z' });

    expect(mockModel.find).toHaveBeenCalledWith({
      date: { $gte: new Date('2026-09-01T00:00:00.000Z'), $lte: new Date('2026-09-30T23:59:59.000Z') },
    });
  });

  it('builds a $gte-only query when only from is given', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({ from: '2026-09-01T00:00:00.000Z' });

    expect(mockModel.find).toHaveBeenCalledWith({ date: { $gte: new Date('2026-09-01T00:00:00.000Z') } });
  });

  it('queries everything when neither from nor to is given', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({});

    expect(mockModel.find).toHaveBeenCalledWith({});
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/calendar/calendar.service.spec.ts`
Expected: FAIL ("service.findAllInRange is not a function")

- [ ] **Step 4: Implement `findAllInRange` in `calendar.service.ts`**

```typescript
// additions to calendar.service.ts
findAllInRange(range: { from?: string; to?: string }): Promise<CalendarEventDocument[]> {
  const filter: FilterQuery<CalendarEventDocument> = {};
  if (range.from || range.to) {
    filter.date = {};
    if (range.from) filter.date.$gte = new Date(range.from);
    if (range.to) filter.date.$lte = new Date(range.to);
  }
  return this.findAll(filter);
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/calendar/calendar.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Wire the query params into `calendar.controller.ts`**

```typescript
// calendar.controller.ts — replace the existing findAll handler
import { Query } from '@nestjs/common';
import { ListCalendarEventsDto } from './dto/list-calendar-events.dto';

@Get()
findAll(@Query() query: ListCalendarEventsDto) {
  return this.calendarService.findAllInRange(query);
}
```

- [ ] **Step 7: Extend `test/calendar.e2e-spec.ts` with date-range coverage**

```typescript
// append inside the existing describe block, as its own `it`
it('filters events by from/to query params', async () => {
  await request(app.getHttpServer())
    .post('/calendar-events')
    .set('Authorization', `Bearer ${managerToken}`)
    .send({ title: 'August viewing', date: '2026-08-10T10:00:00.000Z', startTime: '10:00', endTime: '10:30', type: 'Viewing', location: 'Flat A' })
    .expect(201);

  await request(app.getHttpServer())
    .post('/calendar-events')
    .set('Authorization', `Bearer ${managerToken}`)
    .send({ title: 'October viewing', date: '2026-10-10T10:00:00.000Z', startTime: '10:00', endTime: '10:30', type: 'Viewing', location: 'Flat B' })
    .expect(201);

  const res = await request(app.getHttpServer())
    .get('/calendar-events')
    .query({ from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T23:59:59.000Z' })
    .set('Authorization', `Bearer ${memberToken}`)
    .expect(200);

  expect(res.body).toHaveLength(0);

  const augustRes = await request(app.getHttpServer())
    .get('/calendar-events')
    .query({ from: '2026-08-01T00:00:00.000Z', to: '2026-08-31T23:59:59.000Z' })
    .set('Authorization', `Bearer ${memberToken}`)
    .expect(200);

  expect(augustRes.body).toHaveLength(1);
  expect(augustRes.body[0].title).toBe('August viewing');
});
```

- [ ] **Step 8: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/calendar.e2e-spec.ts`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/modules/calendar test/calendar.e2e-spec.ts
git commit -m "feat: add date-range filtering to calendar event listing"
```

---

### Task 4.6: MeetingModule — Meeting schema, create/list/get

**Files:**
- Create: `backend/src/modules/meeting/schemas/meeting.schema.ts`
- Create: `backend/src/modules/meeting/dto/create-meeting.dto.ts`
- Create: `backend/src/modules/meeting/dto/update-meeting.dto.ts`
- Create: `backend/src/modules/meeting/dto/list-meetings.dto.ts`
- Create: `backend/src/modules/meeting/meeting.service.ts`
- Create: `backend/src/modules/meeting/meeting.service.spec.ts`
- Create: `backend/src/modules/meeting/meeting.controller.ts`
- Create: `backend/src/modules/meeting/meeting.module.ts`
- Modify: `backend/src/app.module.ts` (register `MeetingModule`)
- Create: `backend/test/meeting.e2e-spec.ts`

**Interfaces:**
- Consumes: `User` schema (Phase 1 Task 3) for `hostId`/`attendeeIds`; `@CurrentUser()` (Phase 1 Task 2/8).
- Produces: `MeetingService.findAll(filter: ListMeetingsDto): Promise<MeetingDocument[]>`, `findById(id): Promise<MeetingDocument>`, `create(hostId, dto): Promise<MeetingDocument>` (always sets `status: 'upcoming'`, `hostId` from the caller — never client-supplied). Endpoints: `GET /meetings?status=&search=`, `GET /meetings/:id`, `POST /meetings` — no `@Roles()`, any authenticated user may create a meeting they host.
- Consumed by: Task 4.7 (`update`/`remove` with ownership checks are added there, extending this same service/controller).

- [ ] **Step 1: Write `schemas/meeting.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MeetingDocument = Meeting & Document;

export type MeetingType = 'Sprint' | 'Design' | 'Client' | 'Engineering' | '1:1' | 'Strategy';
export type MeetingStatus = 'live' | 'upcoming';

@Schema({ timestamps: true })
export class Meeting {
  @Prop({ required: true })
  title: string;

  @Prop()
  description?: string;

  @Prop({ required: true })
  date: Date;

  @Prop({ required: true })
  startTime: string;

  @Prop({ required: true })
  endTime: string;

  @Prop({ required: true })
  location: string;

  @Prop()
  locationUrl?: string;

  @Prop({ type: String, enum: ['Sprint', 'Design', 'Client', 'Engineering', '1:1', 'Strategy'], required: true })
  type: MeetingType;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  hostId: Types.ObjectId;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'User' }], default: [] })
  attendeeIds: Types.ObjectId[];

  @Prop({ type: String, enum: ['live', 'upcoming'], default: 'upcoming' })
  status: MeetingStatus;
}

export const MeetingSchema = SchemaFactory.createForClass(Meeting);
```

- [ ] **Step 2: Write the DTOs**

```typescript
// dto/create-meeting.dto.ts
import { ArrayUnique, IsArray, IsDateString, IsIn, IsMongoId, IsOptional, IsString } from 'class-validator';

const MEETING_TYPES = ['Sprint', 'Design', 'Client', 'Engineering', '1:1', 'Strategy'] as const;

export class CreateMeetingDto {
  @IsString() title: string;
  @IsOptional() @IsString() description?: string;
  @IsDateString() date: string;
  @IsString() startTime: string;
  @IsString() endTime: string;
  @IsString() location: string;
  @IsOptional() @IsString() locationUrl?: string;
  @IsIn(MEETING_TYPES) type: (typeof MEETING_TYPES)[number];
  @IsOptional() @IsArray() @ArrayUnique() @IsMongoId({ each: true }) attendeeIds?: string[];
}
```

```typescript
// dto/update-meeting.dto.ts
import { PartialType } from '@nestjs/mapped-types';
import { IsIn, IsOptional } from 'class-validator';
import { CreateMeetingDto } from './create-meeting.dto';

export class UpdateMeetingDto extends PartialType(CreateMeetingDto) {
  @IsOptional() @IsIn(['live', 'upcoming']) status?: 'live' | 'upcoming';
}
```

```typescript
// dto/list-meetings.dto.ts
import { IsIn, IsOptional, IsString } from 'class-validator';

export class ListMeetingsDto {
  @IsOptional() @IsIn(['live', 'upcoming']) status?: 'live' | 'upcoming';
  @IsOptional() @IsString() search?: string;
}
```

- [ ] **Step 3: Write the failing test for `MeetingService`**

```typescript
// meeting.service.spec.ts
import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { MeetingService } from './meeting.service';
import { Meeting } from './schemas/meeting.schema';

describe('MeetingService', () => {
  let service: MeetingService;
  const mockModel = { find: jest.fn(), findById: jest.fn(), create: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [MeetingService, { provide: getModelToken(Meeting.name), useValue: mockModel }],
    }).compile();
    service = module.get(MeetingService);
    jest.clearAllMocks();
  });

  it('lists all meetings sorted by date when no filter is given', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ title: 'Sprint planning' }]) });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAll({});
    expect(mockModel.find).toHaveBeenCalledWith({});
    expect(result).toEqual([{ title: 'Sprint planning' }]);
  });

  it('filters by status', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });
    await service.findAll({ status: 'live' });
    expect(mockModel.find).toHaveBeenCalledWith({ status: 'live' });
  });

  it('filters by a case-insensitive search term across title and description', async () => {
    const sort = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });
    await service.findAll({ search: 'sprint' });
    expect(mockModel.find).toHaveBeenCalledWith({
      $or: [
        { title: { $regex: 'sprint', $options: 'i' } },
        { description: { $regex: 'sprint', $options: 'i' } },
      ],
    });
  });

  it('throws NotFoundException for a missing meeting id', async () => {
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.findById('missing-id')).rejects.toThrow(NotFoundException);
  });

  it('creates a meeting with the caller as host and status upcoming', async () => {
    mockModel.create.mockResolvedValue({ title: 'Sprint planning', hostId: 'u1', status: 'upcoming' });
    const result = await service.create('u1', {
      title: 'Sprint planning', date: '2026-09-01T10:00:00.000Z', startTime: '10:00', endTime: '10:30',
      location: 'Zoom', type: 'Sprint',
    } as any);
    expect(mockModel.create).toHaveBeenCalledWith(expect.objectContaining({ hostId: 'u1', status: 'upcoming' }));
    expect(result.status).toBe('upcoming');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/meeting/meeting.service.spec.ts`
Expected: FAIL with "Cannot find module './meeting.service'"

- [ ] **Step 5: Implement `meeting.service.ts`**

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import { Meeting, MeetingDocument } from './schemas/meeting.schema';
import { CreateMeetingDto } from './dto/create-meeting.dto';
import { ListMeetingsDto } from './dto/list-meetings.dto';

@Injectable()
export class MeetingService {
  constructor(@InjectModel(Meeting.name) private meetingModel: Model<MeetingDocument>) {}

  findAll(filter: ListMeetingsDto): Promise<MeetingDocument[]> {
    const query: FilterQuery<MeetingDocument> = {};
    if (filter.status) query.status = filter.status;
    if (filter.search) {
      query.$or = [
        { title: { $regex: filter.search, $options: 'i' } },
        { description: { $regex: filter.search, $options: 'i' } },
      ];
    }
    return this.meetingModel.find(query).sort({ date: 1 }).exec();
  }

  async findById(id: string): Promise<MeetingDocument> {
    const meeting = await this.meetingModel.findById(id).exec();
    if (!meeting) throw new NotFoundException('Meeting not found');
    return meeting;
  }

  create(hostId: string, dto: CreateMeetingDto): Promise<MeetingDocument> {
    return this.meetingModel.create({ ...dto, hostId, status: 'upcoming' });
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/meeting/meeting.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `meeting.controller.ts`**

```typescript
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { MeetingService } from './meeting.service';
import { CreateMeetingDto } from './dto/create-meeting.dto';
import { ListMeetingsDto } from './dto/list-meetings.dto';

@ApiTags('meetings')
@ApiBearerAuth()
@Controller('meetings')
export class MeetingController {
  constructor(private meetingService: MeetingService) {}

  @Get()
  findAll(@Query() query: ListMeetingsDto) {
    return this.meetingService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.meetingService.findById(id);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateMeetingDto) {
    return this.meetingService.create(user.userId, dto);
  }
}
```

- [ ] **Step 8: Write `meeting.module.ts` and register it in `app.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Meeting, MeetingSchema } from './schemas/meeting.schema';
import { MeetingService } from './meeting.service';
import { MeetingController } from './meeting.controller';

@Module({
  imports: [MongooseModule.forFeature([{ name: Meeting.name, schema: MeetingSchema }])],
  providers: [MeetingService],
  controllers: [MeetingController],
})
export class MeetingModule {}
```

Add `MeetingModule` to the `imports` array in `backend/src/app.module.ts`.

- [ ] **Step 9: Write `test/meeting.e2e-spec.ts` covering create/list/get**

```typescript
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';

describe('MeetingModule (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let hostToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);
    const host = await usersService.create({
      name: 'Katherine Johnson', email: 'katherine@bethy.app', isEmailVerified: true,
    } as any);
    hostToken = (await authService.issueTokens(host._id.toString(), host.email, host.role)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('creates a meeting defaulting hostId and status to the caller/upcoming, then lists and filters it', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'Sprint planning', date: '2026-09-01T10:00:00.000Z', startTime: '10:00', endTime: '10:30', location: 'Zoom', type: 'Sprint' })
      .expect(201);
    expect(createRes.body.status).toBe('upcoming');
    expect(createRes.body.hostId).toBeDefined();

    const listRes = await request(app.getHttpServer())
      .get('/meetings')
      .query({ status: 'upcoming', search: 'sprint' })
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    expect(listRes.body).toHaveLength(1);

    await request(app.getHttpServer())
      .get(`/meetings/${createRes.body._id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
  });
});
```

- [ ] **Step 10: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/meeting.e2e-spec.ts`
Expected: PASS

- [ ] **Step 11: Commit**

```bash
git add src/modules/meeting src/app.module.ts test/meeting.e2e-spec.ts
git commit -m "feat: add MeetingModule with create/list/get endpoints"
```

---

### Task 4.7: MeetingModule — ownership-check enforcement for update/delete

**Files:**
- Modify: `backend/src/modules/meeting/meeting.service.ts` (add `update`, `remove`, private `assertCanManage`)
- Modify: `backend/src/modules/meeting/meeting.service.spec.ts` (add ownership-check tests)
- Modify: `backend/src/modules/meeting/meeting.controller.ts` (add `PATCH /meetings/:id`, `DELETE /meetings/:id`)
- Modify: `backend/test/meeting.e2e-spec.ts` (add host-allowed, admin-allowed, and non-host-non-admin-denied cases)

**Interfaces:**
- Consumes: `MeetingService.findById` (Task 4.6); `AuthenticatedUser` (Phase 1 Task 2) — `{ userId, email, role }`; `Role` enum (Phase 1 Task 2).
- Produces: `MeetingService.update(meetingId, currentUser, dto): Promise<MeetingDocument>`, `remove(meetingId, currentUser): Promise<void>` — both call a private `assertCanManage(meeting, currentUser)` that throws `ForbiddenException` unless `meeting.hostId === currentUser.userId` or `currentUser.role` is `OWNER`/`ADMIN`. Endpoints: `PATCH /meetings/:id`, `DELETE /meetings/:id` — no blanket `@Roles()` guard; the check is inside the service.

- [ ] **Step 1: Write the failing tests for the ownership check**

```typescript
// append to meeting.service.spec.ts
import { ForbiddenException } from '@nestjs/common';
import { Role } from '../../common/enums/role.enum';

describe('MeetingService ownership checks', () => {
  const hostMeeting = {
    _id: 'm1', hostId: { toString: () => 'host-1' }, status: 'upcoming', save: jest.fn(), deleteOne: jest.fn(),
  };

  beforeEach(() => {
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(hostMeeting) });
    hostMeeting.save.mockResolvedValue({ ...hostMeeting, title: 'Updated' });
    hostMeeting.deleteOne.mockResolvedValue(undefined);
  });

  it('allows the host to update their own meeting', async () => {
    const result = await service.update('m1', { userId: 'host-1', email: 'h@bethy.app', role: Role.MEMBER }, { title: 'Updated' });
    expect(result.title).toBe('Updated');
  });

  it('allows an Admin to update a meeting they do not host', async () => {
    const result = await service.update('m1', { userId: 'other-user', email: 'a@bethy.app', role: Role.ADMIN }, { title: 'Updated' });
    expect(result.title).toBe('Updated');
  });

  it('rejects a non-host, non-admin member from updating someone else\'s meeting', async () => {
    await expect(
      service.update('m1', { userId: 'other-user', email: 'm@bethy.app', role: Role.MEMBER }, { title: 'Updated' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects a non-host, non-admin member from deleting someone else\'s meeting', async () => {
    await expect(
      service.remove('m1', { userId: 'other-user', email: 'm@bethy.app', role: Role.MEMBER }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows the host to delete their own meeting', async () => {
    await service.remove('m1', { userId: 'host-1', email: 'h@bethy.app', role: Role.MEMBER });
    expect(hostMeeting.deleteOne).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- src/modules/meeting/meeting.service.spec.ts`
Expected: FAIL ("service.update is not a function")

- [ ] **Step 3: Implement `update`, `remove`, and `assertCanManage` in `meeting.service.ts`**

```typescript
// additions to meeting.service.ts
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { Role } from '../../common/enums/role.enum';
import { UpdateMeetingDto } from './dto/update-meeting.dto';

// ...inside MeetingService class, alongside the existing methods:

async update(meetingId: string, currentUser: AuthenticatedUser, dto: UpdateMeetingDto): Promise<MeetingDocument> {
  const meeting = await this.findById(meetingId);
  this.assertCanManage(meeting, currentUser);
  Object.assign(meeting, dto);
  return meeting.save();
}

async remove(meetingId: string, currentUser: AuthenticatedUser): Promise<void> {
  const meeting = await this.findById(meetingId);
  this.assertCanManage(meeting, currentUser);
  await meeting.deleteOne();
}

private assertCanManage(meeting: MeetingDocument, currentUser: AuthenticatedUser): void {
  const isHost = meeting.hostId.toString() === currentUser.userId;
  const isAdminOrAbove = currentUser.role === Role.OWNER || currentUser.role === Role.ADMIN;
  if (!isHost && !isAdminOrAbove) {
    throw new ForbiddenException('Only the host or an Admin can modify this meeting');
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- src/modules/meeting/meeting.service.spec.ts`
Expected: PASS

- [ ] **Step 5: Add `PATCH`/`DELETE` routes to `meeting.controller.ts`**

```typescript
// additions to meeting.controller.ts
import { Delete, Patch } from '@nestjs/common';
import { UpdateMeetingDto } from './dto/update-meeting.dto';

@Patch(':id')
update(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateMeetingDto) {
  return this.meetingService.update(id, user, dto);
}

@Delete(':id')
remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
  return this.meetingService.remove(id, user);
}
```

- [ ] **Step 6: Extend `test/meeting.e2e-spec.ts` with host-allowed, admin-allowed, and non-host-denied cases**

```typescript
// append inside the existing describe block; add these users in beforeAll alongside `host`:
// const nonHost = await usersService.create({ name: 'Non Host', email: 'nonhost@bethy.app', isEmailVerified: true } as any);
// nonHostToken = (await authService.issueTokens(nonHost._id.toString(), nonHost.email, nonHost.role)).accessToken;
// const admin = await usersService.create({ name: 'Admin User', email: 'admin@bethy.app', isEmailVerified: true, role: Role.ADMIN } as any);
// adminToken = (await authService.issueTokens(admin._id.toString(), admin.email, admin.role)).accessToken;

it('allows the host to update their own meeting', async () => {
  const createRes = await request(app.getHttpServer())
    .post('/meetings')
    .set('Authorization', `Bearer ${hostToken}`)
    .send({ title: 'Design review', date: '2026-09-02T10:00:00.000Z', startTime: '10:00', endTime: '10:30', location: 'Zoom', type: 'Design' })
    .expect(201);

  const updateRes = await request(app.getHttpServer())
    .patch(`/meetings/${createRes.body._id}`)
    .set('Authorization', `Bearer ${hostToken}`)
    .send({ status: 'live' })
    .expect(200);
  expect(updateRes.body.status).toBe('live');
});

it('rejects a non-host, non-admin user from updating or deleting someone else\'s meeting', async () => {
  const createRes = await request(app.getHttpServer())
    .post('/meetings')
    .set('Authorization', `Bearer ${hostToken}`)
    .send({ title: 'Client sync', date: '2026-09-03T10:00:00.000Z', startTime: '10:00', endTime: '10:30', location: 'Zoom', type: 'Client' })
    .expect(201);

  await request(app.getHttpServer())
    .patch(`/meetings/${createRes.body._id}`)
    .set('Authorization', `Bearer ${nonHostToken}`)
    .send({ status: 'live' })
    .expect(403);

  await request(app.getHttpServer())
    .delete(`/meetings/${createRes.body._id}`)
    .set('Authorization', `Bearer ${nonHostToken}`)
    .expect(403);
});

it('allows an Admin to delete a meeting they do not host', async () => {
  const createRes = await request(app.getHttpServer())
    .post('/meetings')
    .set('Authorization', `Bearer ${hostToken}`)
    .send({ title: 'Strategy offsite', date: '2026-09-04T10:00:00.000Z', startTime: '10:00', endTime: '10:30', location: 'HQ', type: 'Strategy' })
    .expect(201);

  await request(app.getHttpServer())
    .delete(`/meetings/${createRes.body._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
});
```

- [ ] **Step 7: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/meeting.e2e-spec.ts`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add src/modules/meeting test/meeting.e2e-spec.ts
git commit -m "feat: add ownership-check enforcement for meeting update/delete"
```

---

# Phase 5: Communication & Insight

Builds `InboxModule`, `ReportsModule`, and `AiAssistantModule` — the last three domain modules from `context.md` §4.8–§4.10. All three depend on Phase 1's common building blocks (`Role` enum, `JwtAuthGuard`/`RolesGuard`, `@Roles()`/`@CurrentUser()`/`@Public()`, `HttpExceptionFilter`, `UploadService`) and, for `AiAssistantModule`/`ReportsModule` specifically, on services assumed to already exist from parallel sibling work:

- `PropertiesService.findAll(): Promise<PropertyDocument[]>`, `TenantsService.findAll(): Promise<TenantDocument[]>`, `MaintenanceService.findAll(): Promise<MaintenanceRequestDocument[]>` — exported by `PropertiesModule`/`TenantsModule`/`MaintenanceModule` (Phase 2A/2B), consumed by `AiAssistantModule` for live-data context.
- A `Task` Mongoose model (`{ projectId, text, done: boolean, createdAt, updatedAt }` per `context.md` §4.5, `@Schema({ timestamps: true })`) registered by `ProjectTaskModule` (Phase 4) and injectable elsewhere via `@InjectModel('Task')` once that module is imported.
- An `Invoice` Mongoose model (`{ amount: number, date: Date, status: string }` per `context.md` §4.6) registered by `BillingModule` (Phase 3) and injectable via `@InjectModel('Invoice')`. This second assumption is an extrapolation beyond what was explicitly specified for the `Task` model — `context.md` §4.9 names "Subscription/revenue" as a report data source, and `Invoice` (§4.6) is the only schema that actually carries an amount, so `ReportsService` reads revenue from it. Confirm `BillingModule`'s real export shape when Phase 3 lands; adjust the import path/model name in Task 5.3 if it differs.

Both assumed-module imports (`ProjectTaskModule`, `BillingModule`) are expected to re-export their `MongooseModule.forFeature(...)` registration the same way `UsersModule` exports `UsersService` — i.e. importing the module makes `@InjectModel('Task')`/`@InjectModel('Invoice')` resolvable elsewhere in the DI graph, which is standard Nest/Mongoose behavior when a module includes `MongooseModule.forFeature` in its own `imports` array (Mongoose models registered via `forFeature` are provided to any module that also imports that same `MongooseModule.forFeature` registration — in practice this plan has each owning module re-import its own `MongooseModule.forFeature([...])` inside the consuming module's `imports` array, exactly as `InboxModule` does for `Message` below, rather than relying on cross-module export of the model token).

## Design note: Inbox folder modeling

`context.md` §4.8 defines `Message` as a single-perspective document (`fromUserId`, `toUserId`, one `folder`). Two designs were considered:

1. **One document per message**, with `folder` computed per-viewer at query time (e.g. `folder = viewerId === toUserId ? 'inbox' : 'sent'`).
2. **Two documents per send** — a `folder: 'sent'` copy owned by the sender and a `folder: 'inbox'` copy owned by the recipient, sharing `subject`/`body`/`label` but otherwise independent.

This plan uses **option 2**. Reasoning: the schema's `read`, `starred`, and `folder` fields are clearly meant to be mutated independently per participant — a recipient starring or archiving a message must never flip `starred`/`folder` on the sender's own copy of it, and a computed-per-viewer `folder` can't represent that divergence (both participants would be forced to share one `read`/`starred`/`folder` state). Two real documents let every mutation (`star`, `archive`, `trash`, marking `read`) act on exactly the row the acting user owns, with a plain `findById` + ownership check — no viewer-aware projection logic anywhere in the query layer. The cost is 2x storage for sent mail and no single `_id` shared between a sender's and recipient's view of "the same" message, which is an acceptable tradeoff for a single-organization app with no message editing/deletion propagation requirement.

---

### Task 5.1: Inbox — Message schema, DTOs, and send/list/read-with-side-effect logic

**Files:**
- Create: `backend/src/modules/inbox/schemas/message.schema.ts`
- Create: `backend/src/modules/inbox/dto/create-message.dto.ts`
- Create: `backend/src/modules/inbox/messages.service.ts`
- Create: `backend/src/modules/inbox/messages.service.spec.ts`
- Create: `backend/src/modules/inbox/inbox.module.ts`

**Interfaces:**
- Consumes: nothing outside Phase 1.
- Produces: `Message` schema/`MessageDocument`/`MessageFolder`/`MessageLabel` types. `MessagesService.send(fromUserId: string, dto: CreateMessageDto): Promise<MessageDocument>` (two-document send, per the design note above; single `drafts` document when `dto.draft` is true). `MessagesService.findAll(currentUserId: string, folder?: MessageFolder, toUserId?: string): Promise<MessageDocument[]>`. `MessagesService.findOne(id: string, currentUserId: string): Promise<MessageDocument>` (marks `read: true` as a side effect when the current user is the recipient and the message is unread). Consumed by: Task 5.2 (star/archive/trash/attachments, controller), and the e2e suite.

- [ ] **Step 1: Write `message.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MessageDocument = Message & Document;
export type MessageFolder = 'inbox' | 'sent' | 'drafts' | 'archive' | 'trash';
export type MessageLabel = 'Project' | 'Client' | 'Meeting' | 'GitHub' | 'Update' | 'Strategy';

@Schema({ timestamps: true })
export class Message {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  fromUserId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  toUserId: Types.ObjectId;

  @Prop({ required: true })
  subject: string;

  @Prop({ required: true })
  body: string;

  @Prop({ type: String, enum: ['inbox', 'sent', 'drafts', 'archive', 'trash'], required: true })
  folder: MessageFolder;

  @Prop({ default: false })
  read: boolean;

  @Prop({ default: false })
  starred: boolean;

  @Prop({ type: String, enum: ['Project', 'Client', 'Meeting', 'GitHub', 'Update', 'Strategy'] })
  label?: MessageLabel;

  @Prop({ type: [String], default: [] })
  attachments: string[];
}

export const MessageSchema = SchemaFactory.createForClass(Message);
```

- [ ] **Step 2: Write `create-message.dto.ts`**

```typescript
import { IsBoolean, IsIn, IsMongoId, IsOptional, IsString } from 'class-validator';

export class CreateMessageDto {
  @IsMongoId() toUserId: string;
  @IsString() subject: string;
  @IsString() body: string;

  @IsOptional()
  @IsIn(['Project', 'Client', 'Meeting', 'GitHub', 'Update', 'Strategy'])
  label?: string;

  @IsOptional()
  @IsBoolean()
  draft?: boolean;
}
```

- [ ] **Step 3: Write the failing tests for `MessagesService.send`, `findAll`, and `findOne`**

```typescript
// messages.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { MessagesService } from './messages.service';
import { Message } from './schemas/message.schema';

describe('MessagesService', () => {
  let service: MessagesService;
  const mockModel: any = { create: jest.fn(), find: jest.fn(), findById: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [MessagesService, { provide: getModelToken(Message.name), useValue: mockModel }],
    }).compile();
    service = module.get(MessagesService);
    jest.clearAllMocks();
  });

  describe('send', () => {
    it('creates a sent copy for the sender and an inbox copy for the recipient', async () => {
      mockModel.create
        .mockResolvedValueOnce({ _id: 's1', folder: 'sent' })
        .mockResolvedValueOnce({ _id: 'i1', folder: 'inbox' });

      const result = await service.send('user-1', {
        toUserId: 'user-2',
        subject: 'Hi',
        body: 'Hello there',
      } as any);

      expect(mockModel.create).toHaveBeenCalledTimes(2);
      expect(mockModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ fromUserId: 'user-1', toUserId: 'user-2', folder: 'sent', read: true }),
      );
      expect(mockModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ fromUserId: 'user-1', toUserId: 'user-2', folder: 'inbox', read: false }),
      );
      expect(result.folder).toBe('sent');
    });

    it('creates a single drafts-folder document when dto.draft is true', async () => {
      mockModel.create.mockResolvedValue({ _id: 'd1', folder: 'drafts' });

      await service.send('user-1', { toUserId: 'user-2', subject: 'Draft', body: 'WIP', draft: true } as any);

      expect(mockModel.create).toHaveBeenCalledTimes(1);
      expect(mockModel.create).toHaveBeenCalledWith(expect.objectContaining({ folder: 'drafts' }));
    });
  });

  describe('findAll', () => {
    const exec = jest.fn();
    beforeEach(() => {
      mockModel.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ exec }) });
    });

    it("defaults to the current user's inbox when no folder is given", async () => {
      exec.mockResolvedValue([]);
      await service.findAll('user-1');
      expect(mockModel.find).toHaveBeenCalledWith({ toUserId: 'user-1' });
    });

    it('queries by fromUserId for the sent folder', async () => {
      exec.mockResolvedValue([]);
      await service.findAll('user-1', 'sent');
      expect(mockModel.find).toHaveBeenCalledWith({ fromUserId: 'user-1', folder: 'sent' });
    });
  });

  describe('findOne', () => {
    it('marks an unread inbox message as read when the recipient opens it', async () => {
      const save = jest.fn();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ fromUserId: 'user-2', toUserId: 'user-1', read: false, save }),
      });

      const message: any = await service.findOne('m1', 'user-1');

      expect(message.read).toBe(true);
      expect(save).toHaveBeenCalled();
    });
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/inbox/messages.service.spec.ts`
Expected: FAIL with "Cannot find module './messages.service'"

- [ ] **Step 5: Implement `messages.service.ts`**

```typescript
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Message, MessageDocument, MessageFolder } from './schemas/message.schema';
import { CreateMessageDto } from './dto/create-message.dto';

@Injectable()
export class MessagesService {
  constructor(@InjectModel(Message.name) private messageModel: Model<MessageDocument>) {}

  async send(fromUserId: string, dto: CreateMessageDto): Promise<MessageDocument> {
    if (dto.draft) {
      return this.messageModel.create({
        fromUserId,
        toUserId: dto.toUserId,
        subject: dto.subject,
        body: dto.body,
        label: dto.label,
        folder: 'drafts',
        read: true,
      });
    }

    const [sentCopy] = await Promise.all([
      this.messageModel.create({
        fromUserId,
        toUserId: dto.toUserId,
        subject: dto.subject,
        body: dto.body,
        label: dto.label,
        folder: 'sent',
        read: true,
      }),
      this.messageModel.create({
        fromUserId,
        toUserId: dto.toUserId,
        subject: dto.subject,
        body: dto.body,
        label: dto.label,
        folder: 'inbox',
        read: false,
      }),
    ]);

    return sentCopy;
  }

  findAll(currentUserId: string, folder?: MessageFolder, toUserId?: string): Promise<MessageDocument[]> {
    const query: Record<string, unknown> = {};

    if (folder === 'sent' || folder === 'drafts') {
      query.fromUserId = currentUserId;
      query.folder = folder;
    } else {
      query.toUserId = toUserId ?? currentUserId;
      if (folder) query.folder = folder;
    }

    return this.messageModel.find(query).sort({ createdAt: -1 }).exec();
  }

  async findOne(id: string, currentUserId: string): Promise<MessageDocument> {
    const message = await this.assertParticipant(id, currentUserId);
    if (message.toUserId.toString() === currentUserId && !message.read) {
      message.read = true;
      await message.save();
    }
    return message;
  }

  protected async assertParticipant(id: string, currentUserId: string): Promise<MessageDocument> {
    const message = await this.messageModel.findById(id).exec();
    if (!message) throw new NotFoundException('Message not found');
    if (message.fromUserId.toString() !== currentUserId && message.toUserId.toString() !== currentUserId) {
      throw new ForbiddenException('Not a participant in this message');
    }
    return message;
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/inbox/messages.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `inbox.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Message, MessageSchema } from './schemas/message.schema';
import { MessagesService } from './messages.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: Message.name, schema: MessageSchema }])],
  providers: [MessagesService],
  exports: [MessagesService],
})
export class InboxModule {}
```

- [ ] **Step 8: Commit**

```bash
git add src/modules/inbox
git commit -m "feat: add Message schema and MessagesService send/list/read logic"
```

---

### Task 5.2: Inbox — star/archive/trash/attachments, controller, and e2e

**Files:**
- Modify: `backend/src/modules/inbox/messages.service.ts` (add `toggleStar`, `archive`, `moveToTrash`, `addAttachment`)
- Modify: `backend/src/modules/inbox/messages.service.spec.ts`
- Create: `backend/src/modules/inbox/messages.controller.ts`
- Modify: `backend/src/modules/inbox/inbox.module.ts` (register controller, import `UploadModule`)
- Modify: `backend/src/app.module.ts` (register `InboxModule`)
- Create: `backend/test/inbox.e2e-spec.ts`

**Interfaces:**
- Consumes: `UploadService.uploadFile` (Phase 1 Task 9), `MessagesService` (Task 5.1).
- Produces: `MessagesService.toggleStar(id, currentUserId): Promise<MessageDocument>`, `archive(id, currentUserId): Promise<MessageDocument>`, `moveToTrash(id, currentUserId): Promise<MessageDocument>`, `addAttachment(id, currentUserId, url): Promise<MessageDocument>`. Endpoints: `GET /messages`, `GET /messages/:id`, `POST /messages`, `PATCH /messages/:id/star`, `PATCH /messages/:id/archive`, `PATCH /messages/:id/trash`, `POST /messages/:id/attachments` (multipart).

- [ ] **Step 1: Write the failing tests for the new service methods**

```typescript
// append to messages.service.spec.ts
describe('toggleStar / archive / moveToTrash / addAttachment', () => {
  const buildMessage = () => ({
    fromUserId: 'user-1',
    toUserId: 'user-2',
    starred: false,
    folder: 'sent',
    attachments: [] as string[],
    save: jest.fn().mockImplementation(function (this: any) { return this; }),
  });

  it('toggles starred on the participant-owned copy', async () => {
    const message = buildMessage();
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(message) });

    const result = await service.toggleStar('m1', 'user-1');

    expect(result.starred).toBe(true);
    expect(message.save).toHaveBeenCalled();
  });

  it('moves a message to the archive folder', async () => {
    const message = buildMessage();
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(message) });

    const result = await service.archive('m1', 'user-1');

    expect(result.folder).toBe('archive');
  });

  it('soft-deletes a message to the trash folder', async () => {
    const message = buildMessage();
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(message) });

    const result = await service.moveToTrash('m1', 'user-1');

    expect(result.folder).toBe('trash');
  });

  it('appends an uploaded attachment URL', async () => {
    const message = buildMessage();
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(message) });

    const result = await service.addAttachment('m1', 'user-1', 'https://res.cloudinary.com/x/file.pdf');

    expect(result.attachments).toContain('https://res.cloudinary.com/x/file.pdf');
  });

  it('denies a non-participant from acting on the message', async () => {
    const message = buildMessage();
    mockModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(message) });

    await expect(service.toggleStar('m1', 'user-3')).rejects.toThrow('Not a participant in this message');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- src/modules/inbox/messages.service.spec.ts`
Expected: FAIL ("service.toggleStar is not a function")

- [ ] **Step 3: Add the new methods to `messages.service.ts`**

```typescript
// additions to messages.service.ts

async toggleStar(id: string, currentUserId: string): Promise<MessageDocument> {
  const message = await this.assertParticipant(id, currentUserId);
  message.starred = !message.starred;
  return message.save();
}

async archive(id: string, currentUserId: string): Promise<MessageDocument> {
  const message = await this.assertParticipant(id, currentUserId);
  message.folder = 'archive';
  return message.save();
}

async moveToTrash(id: string, currentUserId: string): Promise<MessageDocument> {
  const message = await this.assertParticipant(id, currentUserId);
  message.folder = 'trash';
  return message.save();
}

async addAttachment(id: string, currentUserId: string, url: string): Promise<MessageDocument> {
  const message = await this.assertParticipant(id, currentUserId);
  message.attachments.push(url);
  return message.save();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- src/modules/inbox/messages.service.spec.ts`
Expected: PASS

- [ ] **Step 5: Write `messages.controller.ts`**

```typescript
import { Body, Controller, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { MessagesService } from './messages.service';
import { CreateMessageDto } from './dto/create-message.dto';
import { UploadService } from '../upload/upload.service';
import { MessageFolder } from './schemas/message.schema';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('messages')
export class MessagesController {
  constructor(
    private messagesService: MessagesService,
    private uploadService: UploadService,
  ) {}

  @Get()
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('folder') folder?: MessageFolder,
    @Query('toUserId') toUserId?: string,
  ) {
    return this.messagesService.findAll(user.userId, folder, toUserId);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.findOne(id, user.userId);
  }

  @Post()
  send(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateMessageDto) {
    return this.messagesService.send(user.userId, dto);
  }

  @Patch(':id/star')
  star(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.toggleStar(id, user.userId);
  }

  @Patch(':id/archive')
  archive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.archive(id, user.userId);
  }

  @Patch(':id/trash')
  trash(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.moveToTrash(id, user.userId);
  }

  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file'))
  async addAttachment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const { url } = await this.uploadService.uploadFile(file.buffer, 'inbox-attachments');
    return this.messagesService.addAttachment(id, user.userId, url);
  }
}
```

Note: the attachment endpoint's success path (a real Cloudinary round trip) is covered by the `addAttachment` unit test above with `UploadService` out of the picture — same convention Phase 1 Task 9 used for `/uploads` itself, where only the unauthenticated-401 case gets e2e coverage and the real upload behavior is unit-tested against a mocked `cloudinary` module.

- [ ] **Step 6: Update `inbox.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Message, MessageSchema } from './schemas/message.schema';
import { MessagesService } from './messages.service';
import { MessagesController } from './messages.controller';
import { UploadModule } from '../upload/upload.module';

@Module({
  imports: [MongooseModule.forFeature([{ name: Message.name, schema: MessageSchema }]), UploadModule],
  providers: [MessagesService],
  controllers: [MessagesController],
  exports: [MessagesService],
})
export class InboxModule {}
```

Register `InboxModule` in `app.module.ts` imports.

- [ ] **Step 7: Write the e2e suite**

```typescript
// test/inbox.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';

describe('Inbox (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tokenA: string;
  let tokenB: string;
  let tokenC: string;
  let userBId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const userA = await usersService.create({ name: 'Ada', email: 'ada@bethy.app', isEmailVerified: true } as any);
    const userB = await usersService.create({ name: 'Bo', email: 'bo@bethy.app', isEmailVerified: true } as any);
    const userC = await usersService.create({ name: 'Cy', email: 'cy@bethy.app', isEmailVerified: true } as any);
    userBId = userB._id.toString();

    tokenA = (await authService.issueTokens(userA._id.toString(), userA.email, userA.role)).accessToken;
    tokenB = (await authService.issueTokens(userB._id.toString(), userB.email, userB.role)).accessToken;
    tokenC = (await authService.issueTokens(userC._id.toString(), userC.email, userC.role)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  let sentMessageId: string;
  let inboxMessageId: string;

  it('sends a message, creating a sent copy and an inbox copy', async () => {
    const res = await request(app.getHttpServer())
      .post('/messages')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ toUserId: userBId, subject: 'Welcome', body: 'Hi Bo' })
      .expect(201);

    sentMessageId = res.body._id;
    expect(res.body.folder).toBe('sent');

    const inboxRes = await request(app.getHttpServer())
      .get('/messages?folder=inbox')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    expect(inboxRes.body).toHaveLength(1);
    expect(inboxRes.body[0].read).toBe(false);
    inboxMessageId = inboxRes.body[0]._id;
  });

  it('marks the message read when the recipient opens it', async () => {
    const res = await request(app.getHttpServer())
      .get(`/messages/${inboxMessageId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    expect(res.body.read).toBe(true);
  });

  it("stars and archives the recipient's copy independently of the sender's copy", async () => {
    await request(app.getHttpServer())
      .patch(`/messages/${inboxMessageId}/star`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/messages/${inboxMessageId}/archive`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    const sentRes = await request(app.getHttpServer())
      .get(`/messages/${sentMessageId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(sentRes.body.folder).toBe('sent');
  });

  it('denies a non-participant from reading the message', async () => {
    await request(app.getHttpServer())
      .get(`/messages/${inboxMessageId}`)
      .set('Authorization', `Bearer ${tokenC}`)
      .expect(403);
  });
});
```

- [ ] **Step 8: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/inbox.e2e-spec.ts`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/modules/inbox src/app.module.ts test/inbox.e2e-spec.ts
git commit -m "feat: add star/archive/trash/attachments and Inbox controller"
```

---

### Task 5.3: Reports — ExportJob schema and summary aggregation

**Files:**
- Create: `backend/src/modules/reports/schemas/export-job.schema.ts`
- Create: `backend/src/modules/reports/dto/report-summary.dto.ts`
- Create: `backend/src/modules/reports/reports.service.ts`
- Create: `backend/src/modules/reports/reports.service.spec.ts`
- Create: `backend/src/modules/reports/reports.module.ts`

**Interfaces:**
- Consumes: assumed `Task` Mongoose model via `@InjectModel('Task')` (registered by the Phase 4 `ProjectTaskModule`), assumed `Invoice` Mongoose model via `@InjectModel('Invoice')` (registered by the Phase 3 `BillingModule`) — see the module-level note above.
- Produces: `ExportJob` schema/`ExportJobDocument`. `ReportsService.getSummary(range: '7d' | '30d' | '90d'): Promise<ReportSummaryDto>` where `ReportSummaryDto = { tasksCreated, tasksCompleted, completionRate, revenue }`. Consumed by: Task 5.4 (export), Task 5.5 (controller).

- [ ] **Step 1: Write `export-job.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ExportJobDocument = ExportJob & Document;
export type ExportJobType = 'team' | 'report';
export type ExportFormat = 'csv' | 'xlsx';
export type ExportJobStatus = 'pending' | 'completed' | 'failed';

@Schema({ timestamps: true })
export class ExportJob {
  @Prop({ type: String, enum: ['team', 'report'], required: true })
  type: ExportJobType;

  @Prop({ type: String, enum: ['csv', 'xlsx'], required: true })
  format: ExportFormat;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  requestedBy: Types.ObjectId;

  @Prop({ type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' })
  status: ExportJobStatus;

  @Prop()
  fileUrl?: string;
}

export const ExportJobSchema = SchemaFactory.createForClass(ExportJob);
```

- [ ] **Step 2: Write `report-summary.dto.ts`**

```typescript
export class ReportSummaryDto {
  tasksCreated: number;
  tasksCompleted: number;
  completionRate: number;
  revenue: number;
}
```

- [ ] **Step 3: Write the failing test for `ReportsService.getSummary`**

```typescript
// reports.service.spec.ts
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ReportsService } from './reports.service';

describe('ReportsService.getSummary', () => {
  let service: ReportsService;
  const taskModel: any = { aggregate: jest.fn(), find: jest.fn() };
  const invoiceModel: any = { aggregate: jest.fn(), find: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getModelToken('Task'), useValue: taskModel },
        { provide: getModelToken('Invoice'), useValue: invoiceModel },
      ],
    }).compile();
    service = module.get(ReportsService);
    jest.clearAllMocks();
  });

  it('computes tasksCompleted, tasksCreated, completionRate, and revenue for the given range', async () => {
    taskModel.aggregate.mockResolvedValue([{ created: [{ count: 20 }], completed: [{ count: 15 }] }]);
    invoiceModel.aggregate.mockResolvedValue([{ _id: null, total: 4200 }]);

    const result = await service.getSummary('30d');

    expect(result).toEqual({ tasksCreated: 20, tasksCompleted: 15, completionRate: 75, revenue: 4200 });
    expect(taskModel.aggregate).toHaveBeenCalled();
    expect(invoiceModel.aggregate).toHaveBeenCalled();
  });

  it('returns a zero completionRate and zero revenue when there is no data in range', async () => {
    taskModel.aggregate.mockResolvedValue([{ created: [], completed: [] }]);
    invoiceModel.aggregate.mockResolvedValue([]);

    const result = await service.getSummary('7d');

    expect(result).toEqual({ tasksCreated: 0, tasksCompleted: 0, completionRate: 0, revenue: 0 });
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/reports/reports.service.spec.ts`
Expected: FAIL with "Cannot find module './reports.service'"

- [ ] **Step 5: Implement `reports.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ReportSummaryDto } from './dto/report-summary.dto';

type ReportRange = '7d' | '30d' | '90d';

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel('Task') private taskModel: Model<any>,
    @InjectModel('Invoice') private invoiceModel: Model<any>,
  ) {}

  private rangeToDate(range: ReportRange): Date {
    const days = { '7d': 7, '30d': 30, '90d': 90 }[range];
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  }

  async getSummary(range: ReportRange): Promise<ReportSummaryDto> {
    const since = this.rangeToDate(range);

    const [facet] = await this.taskModel.aggregate([
      {
        $facet: {
          created: [{ $match: { createdAt: { $gte: since } } }, { $count: 'count' }],
          completed: [{ $match: { done: true, updatedAt: { $gte: since } } }, { $count: 'count' }],
        },
      },
    ]);
    const tasksCreated: number = facet?.created?.[0]?.count ?? 0;
    const tasksCompleted: number = facet?.completed?.[0]?.count ?? 0;
    const completionRate = tasksCreated === 0 ? 0 : Math.round((tasksCompleted / tasksCreated) * 100);

    const revenueAgg = await this.invoiceModel.aggregate([
      { $match: { status: 'paid', date: { $gte: since } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const revenue: number = revenueAgg[0]?.total ?? 0;

    return { tasksCreated, tasksCompleted, completionRate, revenue };
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/reports/reports.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Write `reports.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ExportJob, ExportJobSchema } from './schemas/export-job.schema';
import { ReportsService } from './reports.service';
import { ProjectTaskModule } from '../project-task/project-task.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [
    ProjectTaskModule,
    BillingModule,
    MongooseModule.forFeature([{ name: ExportJob.name, schema: ExportJobSchema }]),
  ],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
```

Do not register `ReportsModule` in `app.module.ts` yet — it has no controller until Task 5.5, and importing it now only exercises the wiring; register it once the controller exists.

- [ ] **Step 8: Commit**

```bash
git add src/modules/reports
git commit -m "feat: add ExportJob schema and Reports summary aggregation"
```

---

### Task 5.4: Reports — CSV/Excel export generation (`ExportService`)

**Files:**
- Modify: `backend/package.json` (add `exceljs`)
- Create: `backend/src/modules/reports/export.service.ts`
- Create: `backend/src/modules/reports/export.service.spec.ts`
- Modify: `backend/src/modules/reports/reports.service.ts` (add `buildExportRows`, `createExportJob`, `completeExportJob`, `failExportJob`)
- Modify: `backend/src/modules/reports/reports.service.spec.ts`
- Modify: `backend/src/modules/reports/reports.module.ts` (register `ExportService`, export it)

**Interfaces:**
- Produces: `ExportColumn = { key: string; header: string }`. `ExportService.generateBuffer(format: 'csv' | 'xlsx', columns: ExportColumn[], rows: Record<string, unknown>[]): Promise<Buffer>`, `contentType(format): string`. `ReportsService.buildExportRows(sections: string[]): Promise<{ columns: ExportColumn[]; rows: Record<string, unknown>[] }>` (allowed sections: `'tasks' | 'revenue'`, throws `BadRequestException` on unknown sections), `createExportJob(requestedBy, type, format): Promise<ExportJobDocument>`, `completeExportJob(id): Promise<void>`, `failExportJob(id): Promise<void>`.
- Exported from `ReportsModule` so `TeamModule`'s future `/team/export` can reuse `ExportService` without duplicating buffer-generation logic (see the note at the end of Task 5.5).

- [ ] **Step 1: Install `exceljs`**

```bash
cd backend
npm install exceljs
```

- [ ] **Step 2: Write the failing test for `ExportService`**

```typescript
// export.service.spec.ts
import { ExportService } from './export.service';

describe('ExportService', () => {
  let service: ExportService;

  beforeEach(() => {
    service = new ExportService();
  });

  it('generates a CSV buffer containing the header row and data values', async () => {
    const buffer = await service.generateBuffer(
      'csv',
      [
        { key: 'name', header: 'Name' },
        { key: 'status', header: 'Status' },
      ],
      [{ name: 'Fix boiler', status: 'open' }],
    );

    const text = buffer.toString('utf-8');
    expect(text).toContain('Name');
    expect(text).toContain('Fix boiler');
  });

  it('generates a valid XLSX (zip-format) buffer', async () => {
    const buffer = await service.generateBuffer('xlsx', [{ key: 'name', header: 'Name' }], [{ name: 'Fix boiler' }]);

    expect(buffer.length).toBeGreaterThan(0);
    // XLSX files are ZIP archives — first two bytes are the ZIP local file header signature 'PK'.
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
  });

  it('returns the correct content type per format', () => {
    expect(service.contentType('csv')).toBe('text/csv');
    expect(service.contentType('xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/reports/export.service.spec.ts`
Expected: FAIL with "Cannot find module './export.service'"

- [ ] **Step 4: Implement `export.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';

export interface ExportColumn {
  key: string;
  header: string;
}

@Injectable()
export class ExportService {
  async generateBuffer(
    format: 'csv' | 'xlsx',
    columns: ExportColumn[],
    rows: Record<string, unknown>[],
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Export');
    sheet.columns = columns.map((c) => ({ header: c.header, key: c.key }));
    rows.forEach((row) => sheet.addRow(row));

    if (format === 'csv') {
      const buffer = await workbook.csv.writeBuffer();
      return Buffer.from(buffer as ArrayBuffer);
    }
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  contentType(format: 'csv' | 'xlsx'): string {
    return format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/reports/export.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Write the failing tests for `ReportsService.buildExportRows` and the `ExportJob` lifecycle helpers**

```typescript
// append to reports.service.spec.ts
describe('buildExportRows / export job lifecycle', () => {
  let service2: ReportsService;
  const exportJobModel: any = { create: jest.fn(), findByIdAndUpdate: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getModelToken('Task'), useValue: taskModel },
        { provide: getModelToken('Invoice'), useValue: invoiceModel },
        { provide: getModelToken('ExportJob'), useValue: exportJobModel },
      ],
    }).compile();
    service2 = module.get(ReportsService);
    jest.clearAllMocks();
  });

  it('builds rows for the tasks and revenue sections', async () => {
    taskModel.find.mockReturnValue({
      exec: jest.fn().mockResolvedValue([
        { _id: 't1', text: 'Fix boiler', done: true, createdAt: new Date('2026-01-01') },
      ]),
    });
    invoiceModel.find.mockReturnValue({
      exec: jest.fn().mockResolvedValue([
        { _id: 'inv1', amount: 500, status: 'paid', date: new Date('2026-01-02') },
      ]),
    });

    const { columns, rows } = await service2.buildExportRows(['tasks', 'revenue']);

    expect(columns.map((c) => c.key)).toEqual(['section', 'id', 'summary', 'status', 'date']);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ section: 'tasks', summary: 'Fix boiler', status: 'done' });
    expect(rows[1]).toMatchObject({ section: 'revenue', status: 'paid' });
  });

  it('rejects an unknown section', async () => {
    await expect(service2.buildExportRows(['not-a-real-section'])).rejects.toThrow(
      'Unknown report section(s): not-a-real-section',
    );
  });

  it('creates, completes, and fails export jobs', async () => {
    exportJobModel.create.mockResolvedValue({ _id: 'job1' });
    await service2.createExportJob('user-1', 'report', 'csv');
    expect(exportJobModel.create).toHaveBeenCalledWith({
      type: 'report',
      format: 'csv',
      requestedBy: 'user-1',
      status: 'pending',
    });

    await service2.completeExportJob('job1');
    expect(exportJobModel.findByIdAndUpdate).toHaveBeenCalledWith('job1', { status: 'completed' });

    await service2.failExportJob('job1');
    expect(exportJobModel.findByIdAndUpdate).toHaveBeenCalledWith('job1', { status: 'failed' });
  });
});
```

Note: `exportJobModel.findByIdAndUpdate` above is asserted as called directly (no chained `.exec()`) — the implementation below chains `.exec()`, so update the assertions to `expect(exportJobModel.findByIdAndUpdate).toHaveBeenCalledWith(...)` only (the mock's return value doesn't need an `.exec` stub since the real call is awaited on a promise-returning mock function directly in this test double — set `exportJobModel.findByIdAndUpdate.mockReturnValue({ exec: jest.fn().mockResolvedValue({}) })` in a `beforeEach` for this describe block so the chained call resolves).

- [ ] **Step 7: Run test to verify it fails**

Run: `npm run test -- src/modules/reports/reports.service.spec.ts`
Expected: FAIL ("service2.buildExportRows is not a function")

- [ ] **Step 8: Add the export-row builder and job lifecycle methods to `reports.service.ts`**

```typescript
// additions to reports.service.ts
import { BadRequestException, Injectable } from '@nestjs/common';
import { ExportColumn } from './export.service';
import { ExportJobDocument, ExportFormat, ExportJobType } from './schemas/export-job.schema';

// constructor gains: @InjectModel('ExportJob') private exportJobModel: Model<ExportJobDocument>

private static readonly ALLOWED_SECTIONS = ['tasks', 'revenue'] as const;

async buildExportRows(
  sections: string[],
): Promise<{ columns: ExportColumn[]; rows: Record<string, unknown>[] }> {
  const invalid = sections.filter((s) => !ReportsService.ALLOWED_SECTIONS.includes(s as any));
  if (invalid.length > 0) {
    throw new BadRequestException(`Unknown report section(s): ${invalid.join(', ')}`);
  }

  const columns: ExportColumn[] = [
    { key: 'section', header: 'Section' },
    { key: 'id', header: 'ID' },
    { key: 'summary', header: 'Summary' },
    { key: 'status', header: 'Status' },
    { key: 'date', header: 'Date' },
  ];
  const rows: Record<string, unknown>[] = [];

  if (sections.includes('tasks')) {
    const tasks = await this.taskModel.find().exec();
    for (const task of tasks) {
      rows.push({
        section: 'tasks',
        id: task._id.toString(),
        summary: task.text,
        status: task.done ? 'done' : 'open',
        date: task.createdAt instanceof Date ? task.createdAt.toISOString() : '',
      });
    }
  }

  if (sections.includes('revenue')) {
    const invoices = await this.invoiceModel.find().exec();
    for (const invoice of invoices) {
      rows.push({
        section: 'revenue',
        id: invoice._id.toString(),
        summary: `Invoice for ${invoice.amount}`,
        status: invoice.status,
        date: invoice.date instanceof Date ? invoice.date.toISOString() : '',
      });
    }
  }

  return { columns, rows };
}

createExportJob(requestedBy: string, type: ExportJobType, format: ExportFormat): Promise<ExportJobDocument> {
  return this.exportJobModel.create({ type, format, requestedBy, status: 'pending' });
}

async completeExportJob(id: string): Promise<void> {
  await this.exportJobModel.findByIdAndUpdate(id, { status: 'completed' }).exec();
}

async failExportJob(id: string): Promise<void> {
  await this.exportJobModel.findByIdAndUpdate(id, { status: 'failed' }).exec();
}
```

- [ ] **Step 9: Run test to verify it passes**

Run: `npm run test -- src/modules/reports/reports.service.spec.ts`
Expected: PASS

- [ ] **Step 10: Register `ExportService` in `reports.module.ts`**

```typescript
// additions to reports.module.ts
import { ExportService } from './export.service';

// in @Module():
providers: [ReportsService, ExportService],
exports: [ReportsService, ExportService],
```

- [ ] **Step 11: Commit**

```bash
git add package.json package-lock.json src/modules/reports
git commit -m "feat: add exceljs-backed ExportService and report export-row building"
```

---

### Task 5.5: Reports — controller, module wiring, e2e

**Files:**
- Create: `backend/src/modules/reports/dto/export-report.dto.ts`
- Create: `backend/src/modules/reports/reports.controller.ts`
- Modify: `backend/src/modules/reports/reports.module.ts` (register controller)
- Modify: `backend/src/app.module.ts` (register `ReportsModule`)
- Create: `backend/test/reports.e2e-spec.ts`

**Interfaces:**
- Consumes: `ReportsService`, `ExportService` (Tasks 5.3-5.4).
- Produces: `GET /reports/summary?range=7d|30d|90d` (any authenticated user), `POST /reports/export` (`@Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)`, body `{ format, sections }`, streams a downloadable CSV/XLSX buffer).

**Note on `/team/export`:** the frontend's "Export team" modal (`POST /team/export`, body `{ format, scope, fields }`) belongs conceptually to `TeamModule`, which is being written in a parallel sibling task. Since `ExportService` is exported from `ReportsModule` above, `TeamModule`'s implementer should import `ReportsModule` and inject `ExportService` directly rather than duplicating CSV/XLSX generation — build a `TeamService`-side row builder analogous to `ReportsService.buildExportRows` (reading team-roster fields per the `scope`/`fields` request body) and call `this.exportService.generateBuffer(format, columns, rows)`. This is flagged here as a follow-up for `TeamModule`, not implemented in this plan.

- [ ] **Step 1: Write `export-report.dto.ts`**

```typescript
import { IsArray, IsIn, IsString } from 'class-validator';

export class ExportReportDto {
  @IsIn(['csv', 'xlsx']) format: 'csv' | 'xlsx';
  @IsArray() @IsString({ each: true }) sections: string[];
}
```

- [ ] **Step 2: Write `reports.controller.ts`**

```typescript
import { BadRequestException, Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ReportsService } from './reports.service';
import { ExportService } from './export.service';
import { ExportReportDto } from './dto/export-report.dto';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    private reportsService: ReportsService,
    private exportService: ExportService,
  ) {}

  @Get('summary')
  getSummary(@Query('range') range: string) {
    if (!['7d', '30d', '90d'].includes(range)) {
      throw new BadRequestException('range must be one of 7d, 30d, 90d');
    }
    return this.reportsService.getSummary(range as '7d' | '30d' | '90d');
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post('export')
  async export(@CurrentUser() user: AuthenticatedUser, @Body() dto: ExportReportDto, @Res() res: Response) {
    const job = await this.reportsService.createExportJob(user.userId, 'report', dto.format);
    try {
      const { columns, rows } = await this.reportsService.buildExportRows(dto.sections);
      const buffer = await this.exportService.generateBuffer(dto.format, columns, rows);
      await this.reportsService.completeExportJob(job._id.toString());

      res.setHeader('Content-Type', this.exportService.contentType(dto.format));
      res.setHeader('Content-Disposition', `attachment; filename="report-export.${dto.format}"`);
      res.send(buffer);
    } catch (error) {
      await this.reportsService.failExportJob(job._id.toString());
      throw error;
    }
  }
}
```

- [ ] **Step 3: Register the controller in `reports.module.ts`**

```typescript
// additions to reports.module.ts
import { ReportsController } from './reports.controller';

// in @Module():
controllers: [ReportsController],
```

- [ ] **Step 4: Register `ReportsModule` in `app.module.ts` imports**

- [ ] **Step 5: Write the e2e suite**

```typescript
// test/reports.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';

describe('Reports (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let memberToken: string;
  let ownerToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);
    const taskModel: Model<any> = moduleRef.get(getModelToken('Task'));
    const invoiceModel: Model<any> = moduleRef.get(getModelToken('Invoice'));

    const member = await usersService.create({ name: 'Mem', email: 'mem@bethy.app', isEmailVerified: true } as any);
    const owner = await usersService.create({ name: 'Own', email: 'own@bethy.app', isEmailVerified: true } as any);
    await usersService.update(owner._id.toString(), { role: Role.OWNER } as any);

    memberToken = (await authService.issueTokens(member._id.toString(), member.email, Role.MEMBER)).accessToken;
    ownerToken = (await authService.issueTokens(owner._id.toString(), owner.email, Role.OWNER)).accessToken;

    await taskModel.create({ projectId: member._id, text: 'Fix boiler', done: true });
    await taskModel.create({ projectId: member._id, text: 'Repaint hallway', done: false });
    await invoiceModel.create({ amount: 500, date: new Date(), status: 'paid' });
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('returns the report summary for a range', async () => {
    const res = await request(app.getHttpServer())
      .get('/reports/summary?range=30d')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    expect(res.body.tasksCreated).toBe(2);
    expect(res.body.tasksCompleted).toBe(1);
    expect(res.body.revenue).toBe(500);
  });

  it('denies export for a Member role', async () => {
    await request(app.getHttpServer())
      .post('/reports/export')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ format: 'csv', sections: ['tasks'] })
      .expect(403);
  });

  it('allows export for an Owner role and streams a CSV buffer', async () => {
    const res = await request(app.getHttpServer())
      .post('/reports/export')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ format: 'csv', sections: ['tasks', 'revenue'] })
      .expect(200);

    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Fix boiler');
  });
});
```

- [ ] **Step 6: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/reports.e2e-spec.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/modules/reports src/app.module.ts test/reports.e2e-spec.ts
git commit -m "feat: add Reports controller with summary and export endpoints"
```

---

### Task 5.6: AI Assistant — AiConversation/AiMessage schemas and AnthropicService

**Files:**
- Create: `backend/src/modules/ai-assistant/schemas/ai-conversation.schema.ts`
- Create: `backend/src/modules/ai-assistant/schemas/ai-message.schema.ts`
- Create: `backend/src/modules/ai-assistant/anthropic.service.ts`
- Create: `backend/src/modules/ai-assistant/anthropic.service.spec.ts`

**Interfaces:**
- Consumes: `ConfigService` (`anthropic.apiKey`, Phase 1 Task 1). `@anthropic-ai/sdk` was already installed in Phase 1 Task 1's dependency list.
- Produces: `AiConversation`/`AiMessage` schemas. `AnthropicService.sendMessage(systemPrompt: string, messages: { role: 'user' | 'assistant'; content: string }[]): Promise<string>`, calling `claude-sonnet-4-5` via `client.messages.create` and returning the first text block's content. Consumed by: Task 5.7 (`AiAssistantService`).

- [ ] **Step 1: Write `ai-conversation.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AiConversationDocument = AiConversation & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class AiConversation {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true, default: 'New conversation' })
  title: string;
}

export const AiConversationSchema = SchemaFactory.createForClass(AiConversation);
```

- [ ] **Step 2: Write `ai-message.schema.ts`**

```typescript
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AiMessageDocument = AiMessage & Document;
export type AiMessageRole = 'user' | 'assistant';

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class AiMessage {
  @Prop({ type: Types.ObjectId, ref: 'AiConversation', required: true })
  conversationId: Types.ObjectId;

  @Prop({ type: String, enum: ['user', 'assistant'], required: true })
  role: AiMessageRole;

  @Prop({ required: true })
  content: string;
}

export const AiMessageSchema = SchemaFactory.createForClass(AiMessage);
```

- [ ] **Step 3: Write the failing test for `AnthropicService`, mocking `@anthropic-ai/sdk` entirely**

```typescript
// anthropic.service.spec.ts
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicService } from './anthropic.service';

jest.mock('@anthropic-ai/sdk');

describe('AnthropicService', () => {
  let service: AnthropicService;
  let mockCreate: jest.Mock;

  beforeEach(async () => {
    mockCreate = jest.fn();
    (Anthropic as unknown as jest.Mock).mockImplementation(() => ({
      messages: { create: mockCreate },
    }));

    const module = await Test.createTestingModule({
      providers: [
        AnthropicService,
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('test-api-key') } },
      ],
    }).compile();
    service = module.get(AnthropicService);
  });

  it('sends the system prompt and message history to Claude and returns the text reply', async () => {
    mockCreate.mockResolvedValue({ content: [{ type: 'text', text: 'Hello from Claude' }] });

    const result = await service.sendMessage('You are Bethy.', [{ role: 'user', content: 'hi' }]);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'claude-sonnet-4-5',
        system: 'You are Bethy.',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(result).toBe('Hello from Claude');
  });

  it('returns an empty string when the response has no text block', async () => {
    mockCreate.mockResolvedValue({ content: [] });

    const result = await service.sendMessage('sys', []);

    expect(result).toBe('');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm run test -- src/modules/ai-assistant/anthropic.service.spec.ts`
Expected: FAIL with "Cannot find module './anthropic.service'"

- [ ] **Step 5: Implement `anthropic.service.ts`**

```typescript
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

@Injectable()
export class AnthropicService {
  private readonly client: Anthropic;
  private readonly model = 'claude-sonnet-4-5';

  constructor(config: ConfigService) {
    this.client = new Anthropic({ apiKey: config.get<string>('anthropic.apiKey') });
  }

  async sendMessage(systemPrompt: string, messages: AiChatMessage[]): Promise<string> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: systemPrompt,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });

    const textBlock = response.content.find((block) => block.type === 'text');
    return textBlock && 'text' in textBlock ? textBlock.text : '';
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm run test -- src/modules/ai-assistant/anthropic.service.spec.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/modules/ai-assistant/schemas src/modules/ai-assistant/anthropic.service.ts src/modules/ai-assistant/anthropic.service.spec.ts
git commit -m "feat: add AiConversation/AiMessage schemas and AnthropicService"
```

---

### Task 5.7: AI Assistant — live portfolio-data context builder and conversation service

**Files:**
- Create: `backend/src/modules/ai-assistant/dto/create-conversation.dto.ts`
- Create: `backend/src/modules/ai-assistant/dto/post-message.dto.ts`
- Create: `backend/src/modules/ai-assistant/ai-assistant.service.ts`
- Create: `backend/src/modules/ai-assistant/ai-assistant.service.spec.ts`

**Interfaces:**
- Consumes: assumed `PropertiesService.findAll(): Promise<PropertyDocument[]>` (Phase 2A `PropertiesModule`), assumed `TenantsService.findAll(): Promise<TenantDocument[]>` (Phase 2A `TenantsModule`), assumed `MaintenanceService.findAll(): Promise<MaintenanceRequestDocument[]>` (Phase 2B `MaintenanceModule`), `AnthropicService.sendMessage` (Task 5.6).
- Produces: `AiAssistantService.createConversation(userId, title?): Promise<AiConversationDocument>`, `listMessages(conversationId, userId): Promise<AiMessageDocument[]>` (throws `ForbiddenException` if `userId` doesn't own the conversation), `buildSystemPrompt(): Promise<string>` (formats portfolio counts, at-risk tenants, and open maintenance requests — mirrors the old frontend's `getSuggestedActions`/`answerPrompt` logic per `context.md` §4.10), `postMessage(conversationId, userId, content): Promise<AiMessageDocument>` (persists the user message, calls Claude with history + live-data system prompt, persists and returns the assistant reply).

- [ ] **Step 1: Write the DTOs**

```typescript
// dto/create-conversation.dto.ts
import { IsOptional, IsString } from 'class-validator';

export class CreateConversationDto {
  @IsOptional() @IsString() title?: string;
}
```

```typescript
// dto/post-message.dto.ts
import { IsString } from 'class-validator';

export class PostMessageDto {
  @IsString() content: string;
}
```

- [ ] **Step 2: Write the failing tests for `buildSystemPrompt` and `postMessage`**

```typescript
// ai-assistant.service.spec.ts
import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { AiAssistantService } from './ai-assistant.service';
import { AiConversation } from './schemas/ai-conversation.schema';
import { AiMessage } from './schemas/ai-message.schema';
import { AnthropicService } from './anthropic.service';
import { PropertiesService } from '../properties/properties.service';
import { TenantsService } from '../tenants/tenants.service';
import { MaintenanceService } from '../maintenance/maintenance.service';

describe('AiAssistantService', () => {
  let service: AiAssistantService;
  const conversationModel: any = { create: jest.fn(), findById: jest.fn() };
  const messageModel: any = { create: jest.fn(), find: jest.fn() };
  const anthropicService = { sendMessage: jest.fn() };
  const propertiesService = { findAll: jest.fn() };
  const tenantsService = { findAll: jest.fn() };
  const maintenanceService = { findAll: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AiAssistantService,
        { provide: getModelToken(AiConversation.name), useValue: conversationModel },
        { provide: getModelToken(AiMessage.name), useValue: messageModel },
        { provide: AnthropicService, useValue: anthropicService },
        { provide: PropertiesService, useValue: propertiesService },
        { provide: TenantsService, useValue: tenantsService },
        { provide: MaintenanceService, useValue: maintenanceService },
      ],
    }).compile();
    service = module.get(AiAssistantService);
    jest.clearAllMocks();
  });

  describe('buildSystemPrompt', () => {
    it('summarizes portfolio counts, at-risk tenants, and open maintenance requests', async () => {
      propertiesService.findAll.mockResolvedValue([{ status: 'Occupied' }, { status: 'Vacant' }]);
      tenantsService.findAll.mockResolvedValue([
        { name: 'Sam', status: 'At risk', rentDueDay: 1 },
        { name: 'Lee', status: 'Current', rentDueDay: 5 },
      ]);
      maintenanceService.findAll.mockResolvedValue([
        { title: 'Leaking tap', priority: 'High', status: 'IN_PROGRESS' },
        { title: 'Old job', priority: 'Low', status: 'COMPLETED' },
      ]);

      const prompt = await service.buildSystemPrompt();

      expect(prompt).toContain('2 total (1 occupied, 1 vacant)');
      expect(prompt).toContain('At-risk tenants (1)');
      expect(prompt).toContain('Sam');
      expect(prompt).toContain('Open maintenance requests (1)');
      expect(prompt).toContain('Leaking tap');
      expect(prompt).not.toContain('Old job');
    });
  });

  describe('postMessage', () => {
    it('persists the user message, calls Claude with history, and persists the reply', async () => {
      conversationModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ userId: 'user-1' }) });
      messageModel.create.mockResolvedValue({});
      messageModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([{ role: 'user', content: 'What is at risk?' }]),
        }),
      });
      propertiesService.findAll.mockResolvedValue([]);
      tenantsService.findAll.mockResolvedValue([]);
      maintenanceService.findAll.mockResolvedValue([]);
      anthropicService.sendMessage.mockResolvedValue('No tenants are currently at risk.');

      await service.postMessage('conv-1', 'user-1', 'What is at risk?');

      expect(messageModel.create).toHaveBeenCalledWith({
        conversationId: 'conv-1',
        role: 'user',
        content: 'What is at risk?',
      });
      expect(anthropicService.sendMessage).toHaveBeenCalledWith(expect.any(String), [
        { role: 'user', content: 'What is at risk?' },
      ]);
      expect(messageModel.create).toHaveBeenCalledWith({
        conversationId: 'conv-1',
        role: 'assistant',
        content: 'No tenants are currently at risk.',
      });
    });

    it('throws ForbiddenException when the conversation belongs to a different user', async () => {
      conversationModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue({ userId: 'someone-else' }) });

      await expect(service.postMessage('conv-1', 'user-1', 'hi')).rejects.toThrow(ForbiddenException);
    });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test -- src/modules/ai-assistant/ai-assistant.service.spec.ts`
Expected: FAIL with "Cannot find module './ai-assistant.service'"

- [ ] **Step 4: Implement `ai-assistant.service.ts`**

```typescript
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AiConversation, AiConversationDocument } from './schemas/ai-conversation.schema';
import { AiMessage, AiMessageDocument } from './schemas/ai-message.schema';
import { AnthropicService } from './anthropic.service';
import { PropertiesService } from '../properties/properties.service';
import { TenantsService } from '../tenants/tenants.service';
import { MaintenanceService } from '../maintenance/maintenance.service';

@Injectable()
export class AiAssistantService {
  constructor(
    @InjectModel(AiConversation.name) private conversationModel: Model<AiConversationDocument>,
    @InjectModel(AiMessage.name) private messageModel: Model<AiMessageDocument>,
    private anthropicService: AnthropicService,
    private propertiesService: PropertiesService,
    private tenantsService: TenantsService,
    private maintenanceService: MaintenanceService,
  ) {}

  createConversation(userId: string, title?: string): Promise<AiConversationDocument> {
    return this.conversationModel.create({ userId, title: title ?? 'New conversation' });
  }

  private async assertOwnedConversation(conversationId: string, userId: string): Promise<AiConversationDocument> {
    const conversation = await this.conversationModel.findById(conversationId).exec();
    if (!conversation) throw new NotFoundException('Conversation not found');
    if (conversation.userId.toString() !== userId) {
      throw new ForbiddenException('Not the owner of this conversation');
    }
    return conversation;
  }

  async listMessages(conversationId: string, userId: string): Promise<AiMessageDocument[]> {
    await this.assertOwnedConversation(conversationId, userId);
    return this.messageModel.find({ conversationId }).sort({ createdAt: 1 }).exec();
  }

  async buildSystemPrompt(): Promise<string> {
    const [properties, tenants, maintenanceRequests] = await Promise.all([
      this.propertiesService.findAll(),
      this.tenantsService.findAll(),
      this.maintenanceService.findAll(),
    ]);

    const occupied = properties.filter((p: any) => p.status === 'Occupied').length;
    const vacant = properties.filter((p: any) => p.status === 'Vacant').length;
    const atRiskTenants = tenants.filter((t: any) => t.status === 'At risk');
    const openRequests = maintenanceRequests.filter((m: any) => m.status !== 'COMPLETED');

    const atRiskLines = atRiskTenants.length
      ? atRiskTenants.map((t: any) => `- ${t.name} (rent due day ${t.rentDueDay})`).join('\n')
      : 'None';

    const openRequestLines = openRequests.length
      ? openRequests.map((m: any) => `- ${m.title} [${m.priority}] status: ${m.status}`).join('\n')
      : 'None';

    return [
      'You are Bethy, an AI assistant embedded in a property-management SaaS. Ground every answer in the live portfolio data below and suggest concrete in-app actions where relevant.',
      '',
      `Properties: ${properties.length} total (${occupied} occupied, ${vacant} vacant).`,
      `Tenants: ${tenants.length} total.`,
      '',
      `At-risk tenants (${atRiskTenants.length}):`,
      atRiskLines,
      '',
      `Open maintenance requests (${openRequests.length}):`,
      openRequestLines,
    ].join('\n');
  }

  async postMessage(conversationId: string, userId: string, content: string): Promise<AiMessageDocument> {
    await this.assertOwnedConversation(conversationId, userId);

    await this.messageModel.create({ conversationId, role: 'user', content });

    const history = await this.messageModel.find({ conversationId }).sort({ createdAt: 1 }).exec();
    const systemPrompt = await this.buildSystemPrompt();

    const reply = await this.anthropicService.sendMessage(
      systemPrompt,
      history.map((m) => ({ role: m.role, content: m.content })),
    );

    return this.messageModel.create({ conversationId, role: 'assistant', content: reply });
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test -- src/modules/ai-assistant/ai-assistant.service.spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/modules/ai-assistant/dto src/modules/ai-assistant/ai-assistant.service.ts src/modules/ai-assistant/ai-assistant.service.spec.ts
git commit -m "feat: add live portfolio-data context builder and AiAssistantService"
```

---

### Task 5.8: AI Assistant — controller, module, e2e

**Files:**
- Create: `backend/src/modules/ai-assistant/ai-assistant.controller.ts`
- Create: `backend/src/modules/ai-assistant/ai-assistant.module.ts`
- Modify: `backend/src/app.module.ts` (register `AiAssistantModule`)
- Create: `backend/test/ai-assistant.e2e-spec.ts`

**Interfaces:**
- Consumes: `AiAssistantService` (Task 5.7), assumed `PropertiesModule`/`TenantsModule`/`MaintenanceModule` (Phase 2A/2B) exporting `PropertiesService`/`TenantsService`/`MaintenanceService`.
- Produces: `POST /ai-assistant/conversations`, `POST /ai-assistant/conversations/:id/messages`, `GET /ai-assistant/conversations/:id/messages`.

- [ ] **Step 1: Write `ai-assistant.controller.ts`**

```typescript
import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AiAssistantService } from './ai-assistant.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { PostMessageDto } from './dto/post-message.dto';

@ApiTags('ai-assistant')
@ApiBearerAuth()
@Controller('ai-assistant/conversations')
export class AiAssistantController {
  constructor(private aiAssistantService: AiAssistantService) {}

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateConversationDto) {
    return this.aiAssistantService.createConversation(user.userId, dto.title);
  }

  @Post(':id/messages')
  postMessage(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: PostMessageDto) {
    return this.aiAssistantService.postMessage(id, user.userId, dto.content);
  }

  @Get(':id/messages')
  listMessages(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.aiAssistantService.listMessages(id, user.userId);
  }
}
```

- [ ] **Step 2: Write `ai-assistant.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AiConversation, AiConversationSchema } from './schemas/ai-conversation.schema';
import { AiMessage, AiMessageSchema } from './schemas/ai-message.schema';
import { AnthropicService } from './anthropic.service';
import { AiAssistantService } from './ai-assistant.service';
import { AiAssistantController } from './ai-assistant.controller';
import { PropertiesModule } from '../properties/properties.module';
import { TenantsModule } from '../tenants/tenants.module';
import { MaintenanceModule } from '../maintenance/maintenance.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiConversation.name, schema: AiConversationSchema },
      { name: AiMessage.name, schema: AiMessageSchema },
    ]),
    PropertiesModule,
    TenantsModule,
    MaintenanceModule,
  ],
  providers: [AnthropicService, AiAssistantService],
  controllers: [AiAssistantController],
})
export class AiAssistantModule {}
```

Register `AiAssistantModule` in `app.module.ts` imports.

- [ ] **Step 3: Write the e2e suite, overriding `AnthropicService` so tests never call the real Claude API**

```typescript
// test/ai-assistant.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule } from '@nestjs/mongoose';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/modules/users/users.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { AnthropicService } from '../src/modules/ai-assistant/anthropic.service';

describe('AI Assistant (e2e)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(MongooseModule)
      .useModule(MongooseModule.forRoot(mongod.getUri()))
      .overrideProvider(AnthropicService)
      .useValue({ sendMessage: jest.fn().mockResolvedValue('Here is a summary of your portfolio.') })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    const usersService = moduleRef.get(UsersService);
    const authService = moduleRef.get(AuthService);

    const userA = await usersService.create({ name: 'Ada', email: 'ada@bethy.app', isEmailVerified: true } as any);
    const userB = await usersService.create({ name: 'Bo', email: 'bo@bethy.app', isEmailVerified: true } as any);
    tokenA = (await authService.issueTokens(userA._id.toString(), userA.email, userA.role)).accessToken;
    tokenB = (await authService.issueTokens(userB._id.toString(), userB.email, userB.role)).accessToken;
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

    conversationId = createRes.body._id;

    const messageRes = await request(app.getHttpServer())
      .post(`/ai-assistant/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ content: 'Which tenants are at risk?' })
      .expect(201);

    expect(messageRes.body.role).toBe('assistant');
    expect(messageRes.body.content).toBe('Here is a summary of your portfolio.');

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
```

- [ ] **Step 4: Run e2e test to verify it passes**

Run: `npm run test:e2e -- test/ai-assistant.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/ai-assistant src/app.module.ts test/ai-assistant.e2e-spec.ts
git commit -m "feat: add AI Assistant controller, module, and conversation e2e coverage"
```
