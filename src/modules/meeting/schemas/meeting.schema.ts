import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MeetingDocument = Meeting & Document;

export type MeetingType =
  'Sprint' | 'Design' | 'Client' | 'Engineering' | '1:1' | 'Strategy';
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

  @Prop({
    type: String,
    enum: ['Sprint', 'Design', 'Client', 'Engineering', '1:1', 'Strategy'],
    required: true,
  })
  type: MeetingType;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  hostId: Types.ObjectId;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'User' }], default: [] })
  attendeeIds: Types.ObjectId[];

  @Prop({ type: String, enum: ['live', 'upcoming'], default: 'upcoming' })
  status: MeetingStatus;
}

export const MeetingSchema = SchemaFactory.createForClass(Meeting);
