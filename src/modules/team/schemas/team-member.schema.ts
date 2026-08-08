import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Role } from '../../../common/enums/role.enum';

export type TeamMemberDocument = TeamMember & Document;

export enum Department {
  PROPERTY_MANAGEMENT = 'Property Management',
  LEASING = 'Leasing',
  MAINTENANCE = 'Maintenance',
  ACCOUNTING = 'Accounting',
  UNASSIGNED = 'Unassigned',
}

export enum TeamMemberStatus {
  ONLINE = 'online',
  AWAY = 'away',
  OFFLINE = 'offline',
}

@Schema({ timestamps: true })
export class TeamMember {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  jobTitle: string;

  @Prop({ type: String, enum: Department, default: Department.UNASSIGNED })
  department: Department;

  @Prop()
  avatarUrl?: string;

  @Prop({
    type: String,
    enum: TeamMemberStatus,
    default: TeamMemberStatus.OFFLINE,
  })
  status: TeamMemberStatus;

  @Prop({ type: [String], default: [] })
  skills: string[];

  @Prop()
  bio?: string;

  @Prop({ type: String, enum: Role, required: true })
  role: Role;

  @Prop({ default: true })
  active: boolean;
}

export const TeamMemberSchema = SchemaFactory.createForClass(TeamMember);
