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
  @Prop({ required: true })
  title: string;

  @Prop({ required: true })
  description: string;

  @Prop({ type: String, enum: MaintenanceCategory, required: true })
  category: MaintenanceCategory;

  @Prop({ type: String, enum: MaintenancePriority, required: true })
  priority: MaintenancePriority;

  @Prop({ type: Types.ObjectId, ref: 'Property', required: true })
  propertyId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Tenant', required: true })
  tenantId: Types.ObjectId;

  @Prop({
    type: String,
    enum: MaintenanceStatus,
    default: MaintenanceStatus.REPORTED,
  })
  status: MaintenanceStatus;

  @Prop({ type: Types.ObjectId, ref: 'Tradesperson' })
  tradespersonId?: Types.ObjectId;

  @Prop()
  scheduledAt?: Date;

  @Prop()
  feeEstimate?: number;

  @Prop()
  approvedAt?: Date;

  @Prop()
  completedAt?: Date;

  @Prop()
  verificationNote?: string;

  @Prop({ type: [String], default: [] })
  photos: string[];

  @Prop({ default: () => new Date() })
  reportedAt: Date;

  @Prop({ type: [TimelineEntrySchema], default: [] })
  timeline: TimelineEntry[];
}

export const MaintenanceRequestSchema =
  SchemaFactory.createForClass(MaintenanceRequest);
