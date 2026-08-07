import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { Role } from '../../../common/enums/role.enum';

export type UserDocument = User & Document;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop()
  passwordHash?: string;

  @Prop()
  avatarUrl?: string;

  @Prop({ type: String, enum: Role, default: Role.MEMBER })
  role: Role;

  @Prop() phone?: string;
  @Prop() city?: string;
  @Prop() address?: string;
  @Prop() country?: string;
  @Prop() username?: string;
  @Prop() bio?: string;

  @Prop({ default: 'system' })
  theme: 'light' | 'dark' | 'system';

  @Prop({ default: false })
  isEmailVerified: boolean;

  @Prop()
  googleId?: string;
}

export const UserSchema = SchemaFactory.createForClass(User);
