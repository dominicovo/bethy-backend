import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type TenantStatus = 'Current' | 'Pending' | 'At risk';
export const TENANT_STATUSES: TenantStatus[] = [
  'Current',
  'Pending',
  'At risk',
];

export type RentBillingPeriod = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export const RENT_BILLING_PERIODS: RentBillingPeriod[] = [
  'WEEKLY',
  'MONTHLY',
  'QUARTERLY',
  'YEARLY',
];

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
