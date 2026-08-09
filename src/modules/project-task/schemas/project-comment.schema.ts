import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ProjectCommentDocument = ProjectComment & Document;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class ProjectComment {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  authorId: Types.ObjectId;

  @Prop({ required: true })
  text: string;
}

export const ProjectCommentSchema =
  SchemaFactory.createForClass(ProjectComment);
