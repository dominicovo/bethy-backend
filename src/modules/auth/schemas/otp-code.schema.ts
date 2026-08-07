import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type OtpCodeDocument = OtpCode & Document;

@Schema({ timestamps: true })
export class OtpCode {
  @Prop({ required: true, lowercase: true }) email: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true, enum: ['signup', 'reset'] })
  purpose: 'signup' | 'reset';
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ default: false }) consumed: boolean;
}

export const OtpCodeSchema = SchemaFactory.createForClass(OtpCode);
