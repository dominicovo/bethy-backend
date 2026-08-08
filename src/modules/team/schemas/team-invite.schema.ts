import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { Role } from '../../../common/enums/role.enum';

export type TeamInviteDocument = TeamInvite & Document;

@Schema({ timestamps: true })
export class TeamInvite {
  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: String, enum: Role, required: true })
  role: Role;

  @Prop({ required: true, unique: true })
  token: string;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop()
  acceptedAt?: Date;
}

export const TeamInviteSchema = SchemaFactory.createForClass(TeamInvite);
