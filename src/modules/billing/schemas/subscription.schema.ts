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
