import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  FURNISHED_STATUSES,
  HOUSE_TYPES,
  OCCUPANCY_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from '../schemas/property.schema';
import type {
  FurnishedStatus,
  HouseType,
  OccupancyType,
  PropertyStatus,
  PropertyType,
} from '../schemas/property.schema';
import { UnitDto } from './unit.dto';

export class CreatePropertyDto {
  @IsString() name: string;
  @IsString() address: string;
  @IsString() city: string;
  @IsIn(PROPERTY_STATUSES) status: PropertyStatus;
  @IsIn(HOUSE_TYPES) houseType: HouseType;
  @IsIn(PROPERTY_TYPES) propertyType: PropertyType;
  @IsIn(OCCUPANCY_TYPES) occupancyType: OccupancyType;

  @IsOptional() @IsInt() @Min(0) bedrooms?: number;
  @IsOptional() @IsInt() @Min(0) bathrooms?: number;
  @IsOptional() @IsIn(FURNISHED_STATUSES) furnished?: FurnishedStatus;
  @IsOptional() @IsString() parking?: string;
  @IsOptional() @IsString() petsPolicy?: string;
  @IsOptional() @IsNumber() @Min(0) rentAmount?: number;
  @IsOptional() @IsNumber() @Min(0) depositAmount?: number;
  @IsOptional() @IsDateString() availableFrom?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  amenities?: string[];

  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() enquiryNotes?: string;
  @IsOptional() @IsString() accessNotes?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UnitDto)
  units?: UnitDto[];
}
