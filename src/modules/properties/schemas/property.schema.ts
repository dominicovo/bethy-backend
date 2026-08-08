import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type PropertyStatus = 'Occupied' | 'Leasing' | 'Vacant';
export const PROPERTY_STATUSES: PropertyStatus[] = [
  'Occupied',
  'Leasing',
  'Vacant',
];

export type HouseType =
  | 'Detached'
  | 'Semi-detached'
  | 'Terraced'
  | 'Flat'
  | 'Bungalow'
  | 'Studio'
  | 'Commercial';
export const HOUSE_TYPES: HouseType[] = [
  'Detached',
  'Semi-detached',
  'Terraced',
  'Flat',
  'Bungalow',
  'Studio',
  'Commercial',
];

export type PropertyType =
  | 'Residential'
  | 'Commercial'
  | 'Mixed use'
  | 'Student accommodation'
  | 'Short let';
export const PROPERTY_TYPES: PropertyType[] = [
  'Residential',
  'Commercial',
  'Mixed use',
  'Student accommodation',
  'Short let',
];

export type OccupancyType =
  | 'Single occupant'
  | 'Family let'
  | 'House share'
  | 'HMO'
  | 'Multi-unit'
  | 'Vacant';
export const OCCUPANCY_TYPES: OccupancyType[] = [
  'Single occupant',
  'Family let',
  'House share',
  'HMO',
  'Multi-unit',
  'Vacant',
];

export type FurnishedStatus = 'Furnished' | 'Part-furnished' | 'Unfurnished';
export const FURNISHED_STATUSES: FurnishedStatus[] = [
  'Furnished',
  'Part-furnished',
  'Unfurnished',
];

export type UnitStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'MAINTENANCE';
export const UNIT_STATUSES: UnitStatus[] = [
  'AVAILABLE',
  'OCCUPIED',
  'RESERVED',
  'MAINTENANCE',
];

export type UnitDocument = Unit & Document;

@Schema({ _id: true })
export class Unit {
  @Prop({ required: true })
  label: string;

  @Prop({ required: true, min: 0 })
  rentAmount: number;

  @Prop({ type: String, enum: UNIT_STATUSES, default: 'AVAILABLE' })
  status: UnitStatus;
}

export const UnitSchema = SchemaFactory.createForClass(Unit);

export type PropertyDocument = Property & Document;

@Schema({ timestamps: true })
export class Property {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  address: string;

  @Prop({ required: true })
  city: string;

  @Prop({ type: String, enum: PROPERTY_STATUSES, required: true })
  status: PropertyStatus;

  @Prop({ type: String, enum: HOUSE_TYPES, required: true })
  houseType: HouseType;

  @Prop({ type: String, enum: PROPERTY_TYPES, required: true })
  propertyType: PropertyType;

  @Prop({ type: String, enum: OCCUPANCY_TYPES, required: true })
  occupancyType: OccupancyType;

  @Prop() bedrooms?: number;
  @Prop() bathrooms?: number;

  @Prop({ type: String, enum: FURNISHED_STATUSES })
  furnished?: FurnishedStatus;

  @Prop() parking?: string;
  @Prop() petsPolicy?: string;
  @Prop() rentAmount?: number;
  @Prop() depositAmount?: number;
  @Prop() availableFrom?: Date;

  @Prop({ type: [String], default: [] })
  amenities: string[];

  @Prop() notes?: string;
  @Prop() enquiryNotes?: string;
  @Prop() accessNotes?: string;

  @Prop({ type: [UnitSchema], default: [] })
  units: Types.DocumentArray<UnitDocument>;
}

export const PropertySchema = SchemaFactory.createForClass(Property);
