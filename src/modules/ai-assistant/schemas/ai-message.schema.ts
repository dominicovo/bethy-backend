import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AiMessageDocument = AiMessage & Document;
export type AiMessageRole = 'user' | 'assistant';

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class AiMessage {
  @Prop({ type: Types.ObjectId, ref: 'AiConversation', required: true })
  conversationId: Types.ObjectId;

  @Prop({ type: String, enum: ['user', 'assistant'], required: true })
  role: AiMessageRole;

  @Prop({ required: true })
  content: string;
}

export const AiMessageSchema = SchemaFactory.createForClass(AiMessage);
