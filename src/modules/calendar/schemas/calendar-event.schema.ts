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
  // see the create DTO for the validation that enforces this at the API boundary.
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
