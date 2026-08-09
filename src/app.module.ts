import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import configuration from './config/configuration';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UsersModule } from './modules/users/users.module';
import { AuthModule } from './modules/auth/auth.module';
import { UploadModule } from './modules/upload/upload.module';
import { WorkspaceModule } from './modules/workspace/workspace.module';
import { PropertiesModule } from './modules/properties/properties.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { TeamModule } from './modules/team/team.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { BillingModule } from './modules/billing/billing.module';
import { ProjectTaskModule } from './modules/project-task/project-task.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { MeetingModule } from './modules/meeting/meeting.module';
import { InboxModule } from './modules/inbox/inbox.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('mongoUri'),
      }),
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),
    UsersModule,
    AuthModule,
    UploadModule,
    WorkspaceModule,
    PropertiesModule,
    TenantsModule,
    TeamModule,
    MaintenanceModule,
    BillingModule,
    ProjectTaskModule,
    CalendarModule,
    MeetingModule,
    InboxModule,
    ReportsModule,
    AiAssistantModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
