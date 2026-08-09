import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AiConversationDocument = AiConversation & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class AiConversation {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true, default: 'New conversation' })
  title: string;
}

export const AiConversationSchema =
  SchemaFactory.createForClass(AiConversation);
