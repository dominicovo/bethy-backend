import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { MaintenanceCategory } from './maintenance-request.schema';

export type TradespersonDocument = Tradesperson & Document;

@Schema({ timestamps: true })
export class Tradesperson {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  specialty: string;

  @Prop({ type: String, enum: MaintenanceCategory, required: true })
  category: MaintenanceCategory;

  @Prop({ required: true, min: 0, max: 5 })
  rating: number;

  @Prop({ required: true })
  phone: string;

  @Prop({ required: true })
  platform: string;
}

export const TradespersonSchema = SchemaFactory.createForClass(Tradesperson);
