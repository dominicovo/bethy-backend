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

  @Prop({
    type: String,
    enum: ['pending', 'completed', 'failed'],
    default: 'pending',
  })
  status: ExportJobStatus;

  @Prop()
  fileUrl?: string;
}

export const ExportJobSchema = SchemaFactory.createForClass(ExportJob);
