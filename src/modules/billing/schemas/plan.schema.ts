import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PlanKey = 'pro' | 'business' | 'enterprise';
export type PlanDocument = Plan & Document;

@Schema({ timestamps: true })
export class Plan {
  @Prop({
    required: true,
    unique: true,
    enum: ['pro', 'business', 'enterprise'],
  })
  key: PlanKey;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  price: number;

  @Prop({ required: true })
  period: string;

  // `null` means unlimited (e.g. the enterprise tier). Never treat `null` as
  // "zero allowed" — cap-enforcement (Task 3.5) must check `=== null` explicitly.
  @Prop({ type: Number, default: null })
  unitCap: number | null;

  // Same null-means-unlimited semantic as `unitCap`.
  @Prop({ type: Number, default: null })
  teamCap: number | null;

  @Prop({ type: [String], default: [] })
  features: string[];
}

export const PlanSchema = SchemaFactory.createForClass(Plan);
