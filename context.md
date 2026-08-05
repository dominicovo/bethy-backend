# Bethy Backend — Context & Design Spec

**Status:** Approved design, ready for implementation planning.
**Companion doc:** `plan.md` (phased implementation plan derived from this spec).

## 1. Background

`bethy-frontend` is a Next.js 14 / React 18 property-management SaaS ("Bethy AI") covering: auth, properties, tenants, maintenance requests (with an AI-agent-driven repair pipeline), a team roster, a generic project/task tracker, billing, a calendar (AI-receptionist-booked viewings), meetings, an inbox, reports, an "Ask Bethy" AI assistant, and settings.

The frontend currently has **zero backend integration**. Every "data layer" is a generic `useLocalCollection` hook that reads/writes `window.localStorage`, seeded from static mock data files. No `fetch`/`axios` calls, no env vars, no real auth, no real payments, no real AI, no real file uploads exist anywhere in the codebase today — confirmed via repo-wide search. This document specifies the real backend (NestJS + MongoDB/Mongoose + Cloudinary) that will replace that mock layer, based on a full audit of the frontend's implied data models, user flows, and integration points (Stripe references in Billing, Google button in Auth, "Ask Bethy" chat UI, photo-upload UI in Maintenance, avatar/logo upload stubs in Settings, etc.).

The backend project already exists as a bare NestJS 11 scaffold at `backend/` (default `AppModule`/`AppController`/`AppService`, Jest configured, no dependencies beyond `@nestjs/core` et al.).

## 2. Scope decisions

These were confirmed with the product owner before writing this spec:

| Decision | Choice | Why |
|---|---|---|
| Multi-tenancy | **Single-organization** — one shared dataset, no company/org entity | Matches current frontend data shapes (no org id anywhere); can be retrofitted later if multi-company support becomes a real requirement |
| Auth | **JWT (access + refresh) + email OTP + Google OAuth** | Matches the existing register → OTP verify → login flow, forgot-password → OTP → change-password flow, and the (currently decorative) Google button |
| Roles/permissions | **Full RBAC** — `Owner \| Admin \| Manager \| Member` | Matches the intent of the Viewer/Editor/Admin invite picker (currently decorative/unwired); cheaper to build now than retrofit onto an open API |
| AI Assistant | **Real LLM integration — Anthropic Claude** | Replaces the current keyword-matching `answerPrompt`/`getSuggestedActions` logic; Claude's default no-training-on-API-data policy matches the frontend's own Help FAQ privacy claim |
| Payments | **Real Stripe integration** (Checkout/Subscriptions + webhooks) | Billing UI explicitly references Stripe ("Managed securely via Stripe"); server must own plan-cap enforcement (unitCap/teamCap) rather than trusting client-computed usage |
| Project-task module | **In scope** | Build a real API for it despite it being functionally disconnected from the property-management domain in the current frontend (no property/tenant links, non-functional create/edit stubs) |
| Real-time | **REST only for v1** | Nothing in the current frontend actually expects live push; simpler infra. Revisit WebSockets later for inbox/chat if needed |
| Email provider | **Resend** | Modern API, good NestJS DX, used for OTP delivery and transactional email (invites, notifications) |
| Export/reports | **Real CSV/Excel generation** (PDF deferred) | Team "Export team" and Reports "Export report" are currently non-functional stubs; CSV/Excel is achievable without heavy new infra (e.g. `exceljs`) |
| File storage | **Cloudinary**, behind a shared `UploadModule` | Per project requirement; covers profile avatar, workspace logo, maintenance request photos, inbox attachments |
| Deployment target | **Generic / undecided** | Plan for a containerized NestJS app (Dockerfile + `.env` config) deployable to any Node host; no host-specific work now |

## 3. Architecture

**Style:** NestJS modular monolith. One Nest module per domain, each with its own controller/service/schema, communicating in-process (no message bus/microservices) — appropriate given single-org scope and heavy cross-domain references (maintenance ↔ property ↔ tenant; dashboard aggregates across properties/tenants/maintenance/calendar).

**Core stack:**
- **Framework:** NestJS 11 (existing scaffold)
- **Database:** MongoDB via Mongoose (`@nestjs/mongoose`)
- **Auth:** `@nestjs/jwt` + `passport-jwt` (access + refresh tokens), `passport-google-oauth20` (Google login), `bcrypt` (password hashing)
- **Validation:** `class-validator` + `class-transformer`, global `ValidationPipe`
- **File storage:** Cloudinary SDK, wrapped in a shared `UploadModule`/`UploadService`
- **Payments:** `stripe` SDK — Checkout Sessions, Subscriptions, webhook signature verification
- **Email:** Resend SDK — OTP codes, password reset, team invites
- **AI:** `@anthropic-ai/sdk` — Claude Messages API for the AI assistant
- **Docs:** `@nestjs/swagger`
- **Security:** `helmet`, `@nestjs/throttler`, CORS locked to the frontend origin
- **Testing:** Jest (unit) + Supertest (e2e) — already scaffolded

**Module list:** `AuthModule`, `UsersModule`, `WorkspaceModule` (settings), `UploadModule`, `PropertiesModule`, `TenantsModule`, `TeamModule`, `MaintenanceModule`, `BillingModule`, `ProjectTaskModule`, `CalendarModule`, `MeetingModule`, `InboxModule`, `ReportsModule`, `AiAssistantModule`.

**Authorization model:** `RolesGuard` + `@Roles(...)` decorator, applied per-endpoint. Role hierarchy: `Owner > Admin > Manager > Member`. Examples: only `Owner`/`Admin` can manage billing or remove team members; `Member` can be restricted to read-only on properties/tenants depending on final per-endpoint rules (finalized during implementation, not exhaustively enumerated here).

## 4. Domain model

### 4.1 Auth & identity

**User**
```
name, email (unique), passwordHash, avatarUrl?, role: Owner|Admin|Manager|Member,
phone?, city?, address?, country?, username?, bio?, theme: light|dark|system,
isEmailVerified: bool, googleId?: string, createdAt, updatedAt
```

**OtpCode** — `userId | email, code, purpose: signup|reset, expiresAt, consumed: bool`. Backs the 6-digit OTP screen for both signup verification and forgot-password.

**RefreshToken / Session** — `userId, tokenHash, deviceInfo, ipAddress, userAgent, lastActiveAt, revoked: bool, createdAt`. Backs "remember me" (long-lived refresh token) and the Settings → Security "Active sessions" list (real list + real revoke, replacing today's hardcoded `SESSIONS` array).

**Workspace** — single document (single-org): `name, slug, logoUrl?, allowInvites: bool, publicProjects: bool`.

### 4.2 Property management

**Property**
```
name, address, city, status: Occupied|Leasing|Vacant,
houseType: Detached|Semi-detached|Terraced|Flat|Bungalow|Studio|Commercial,
propertyType: Residential|Commercial|"Mixed use"|"Student accommodation"|"Short let",
occupancyType: "Single occupant"|"Family let"|"House share"|HMO|"Multi-unit"|Vacant,
bedrooms?, bathrooms?, furnished?: Furnished|"Part-furnished"|Unfurnished,
parking?, petsPolicy?, rentAmount?, depositAmount?, availableFrom?: Date,
amenities?, notes?, enquiryNotes?, accessNotes?,
units: [{ label, rentAmount, status: AVAILABLE|OCCUPIED|RESERVED|MAINTENANCE }]
```
`enquiryNotes`/`accessNotes`/`amenities`/`notes` are explicitly labeled in the frontend as "AI receptionist knowledge" — surfaced to the AI assistant/calendar-booking context.

**Tenant**
```
name, email, phone, propertyId (ref Property), unitId (ref into property.units — a real
subdocument reference, fixing the current frontend's string-label matching),
status: Current|Pending|"At risk", rentAmount, rentBillingPeriod: WEEKLY|MONTHLY|QUARTERLY|YEARLY,
rentDueDay: 1-31
```

### 4.3 Maintenance

**MaintenanceRequest**
```
title, description, category: Plumbing|Electrical|HVAC|Appliance|Structural|"Pest Control"|General,
priority: Low|Medium|High|Emergency,
propertyId (ref Property), tenantId (ref Tenant),
status: REPORTED|SCOUTING|AWAITING_APPROVAL|IN_PROGRESS|COMPLETED,
tradespersonId? (ref Tradesperson), scheduledAt?, feeEstimate?, approvedAt?, completedAt?,
verificationNote?, photos: [cloudinaryUrl], reportedAt,
timeline: [{ actor: tenant|agent|manager, message, at }]
```
Status transitions are a strict state machine enforced server-side (only the forward/backward transitions the frontend UI exercises are legal: REPORTED→SCOUTING, SCOUTING→AWAITING_APPROVAL, AWAITING_APPROVAL→IN_PROGRESS, AWAITING_APPROVAL→SCOUTING (decline), IN_PROGRESS→COMPLETED).

**Tradesperson** — `name, specialty, category, rating, phone, platform`. Promoted from the frontend's hardcoded roster (`tradespersonRoster.js`) into a real collection; "sourcing" logic (currently `Math.random()` pick by category) becomes a real query, with room to later integrate an external trades marketplace API (the frontend's fictional "FixNetwork" platform field hints at this).

### 4.4 Team

**TeamMember** — either a profile document linked 1:1 to `User` (post-signup) or a lightweight pending-invite record pre-signup: `jobTitle, department: "Property Management"|Leasing|Maintenance|Accounting|Unassigned, avatarUrl?, status: online|away|offline, skills: string[], bio?`, plus the real RBAC `role` (finally wired to the invite modal's Viewer/Editor/Admin picker — mapped to `Member/Manager/Admin`). Invite flow: create pending member + invite token, email via Resend, accept-invite endpoint converts it into a real `User`.

### 4.5 Project/task tracker (generic productivity module)

**Project** — `name, category: "Design System"|Web|Backend|Product|Data, description, status: "Not Started"|"In Progress"|Review|Completed|Overdue, priority: Low|Medium|High, dueDate, memberIds: [ref User]`.

**Task** — `projectId (ref Project), text, done: bool`.

**ProjectComment** — `projectId (ref Project), authorId (ref User), text, createdAt`.

### 4.6 Billing

**Plan** (seeded, not user-editable) — `key: pro|business|enterprise, name, price, period, unitCap, teamCap, features: string[]`.

**Subscription** — `planId (ref Plan), stripeCustomerId, stripeSubscriptionId, status, billingCycle: monthly|yearly`. Server enforces `unitCap`/`teamCap` on property/unit and team-member creation (currently computed client-side only, from `planLimits.js`) — creation endpoints reject over-cap requests with a `PlanLimitExceededException`.

**Invoice** — synced from Stripe webhook events (`id, date, amount, status, stripeInvoiceId, downloadUrl`), replacing the hardcoded `INVOICES` mock array.

### 4.7 Calendar & meetings

**CalendarEvent** — `title, description, date (real ISO datetime — fixes the current frontend's day-of-month-only field, which has no real month/year), startTime, endTime, type: Viewing|"Follow-up"|Lease|Maintenance|..., location, propertyId? (ref Property), attendees: string[], transcript?: [{ speaker, text }]`. Framed as AI-receptionist-booked viewings; `transcript` supports the call-transcript feature shown in the edit modal.

**Meeting** — `title, description, date, startTime, endTime, location, locationUrl?, type: Sprint|Design|Client|Engineering|"1:1"|Strategy, hostId (ref User), attendeeIds: [ref User], status: live|upcoming`.

### 4.8 Inbox

**Message** — `fromUserId (ref User), toUserId (ref User), subject, body, folder: inbox|sent|drafts|archive|trash, read: bool, starred: bool, label?: Project|Client|Meeting|GitHub|Update|Strategy, attachments: [cloudinaryUrl]`.

### 4.9 Reports

No new persisted entity beyond source data (Task, MaintenanceRequest, Subscription/revenue) — report figures (7d/30d/90d task velocity, revenue, team breakdown, project health) are computed on demand by aggregation queries. **ExportJob** — `type: team|report, format: csv|xlsx, requestedBy, status, fileUrl?` for the real CSV/Excel export flow.

### 4.10 AI Assistant

**AiConversation** — `userId (ref User), title, createdAt`.

**AiMessage** — `conversationId (ref AiConversation), role: user|assistant, content, createdAt`.

The assistant endpoint calls Claude with a system prompt plus a live-data context block (summaries of properties/tenants/maintenance, mirroring today's `getSuggestedActions`/`answerPrompt` logic) so it can answer questions like "which tenants are at risk" or "summarize open maintenance requests" grounded in real data, and suggest actions linking back into the app.

## 5. Cross-cutting concerns

- **Validation:** DTOs on every endpoint via `class-validator`/`class-transformer`; global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.
- **Error handling:** global exception filter → consistent `{ statusCode, message, error }` response shape; domain exceptions (e.g. `PlanLimitExceededException`, `InvalidStatusTransitionException`) mapped to correct HTTP status codes.
- **File uploads:** all uploads (avatar, workspace logo, maintenance photos, inbox attachments) go through `UploadModule`, which streams to Cloudinary and persists only `{ url, publicId }` on the owning document — never raw file bytes or base64 in MongoDB (fixes the current frontend's base64-in-memory approach for maintenance photos).
- **Security:** `helmet`, CORS restricted to the frontend origin, `@nestjs/throttler` on `/auth/*` and OTP endpoints specifically, bcrypt (cost factor ≥ 10) for password hashing, secrets via `.env` + `@nestjs/config` (never committed).
- **Testing:** unit tests per service (Jest); e2e tests per module (Supertest) covering at minimum one full CRUD flow and one permission-denied (RBAC) case per protected module.
- **API docs:** `@nestjs/swagger`, served at `/api/docs` in non-production environments.
- **Seeding:** a seed script for the three `Plan` tiers, and optionally demo data mirroring the frontend's mock fixtures for local development.

## 6. Explicit non-goals (v1)

- Multi-organization/multi-tenant SaaS support (revisit if/when a second property-management company needs onboarding).
- WebSocket/real-time push (inbox, meeting "live" status, maintenance timeline) — REST + client refetch only.
- PDF report generation (CSV/Excel only).
- Enforcing the Workspace section's `allowInvites`/`publicProjects` toggles beyond storing them (not currently wired to any real permission logic in the frontend either).
- Integrating a real external tradesperson marketplace (the "FixNetwork" platform stays a label on the `Tradesperson` collection, not a live integration).
