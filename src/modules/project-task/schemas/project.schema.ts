import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ProjectDocument = Project & Document;

export const PROJECT_CATEGORIES = [
  'Design System',
  'Web',
  'Backend',
  'Product',
  'Data',
] as const;
export const PROJECT_STATUSES = [
  'Not Started',
  'In Progress',
  'Review',
  'Completed',
  'Overdue',
] as const;
export const PROJECT_PRIORITIES = ['Low', 'Medium', 'High'] as const;

export type ProjectCategory = (typeof PROJECT_CATEGORIES)[number];
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type ProjectPriority = (typeof PROJECT_PRIORITIES)[number];

@Schema({ timestamps: true })
export class Project {
  @Prop({ required: true })
  name: string;

  @Prop({ type: String, enum: PROJECT_CATEGORIES, required: true })
  category: ProjectCategory;

  @Prop({ required: true })
  description: string;

  @Prop({
    type: String,
    enum: PROJECT_STATUSES,
    default: 'Not Started',
  })
  status: ProjectStatus;

  @Prop({ type: String, enum: PROJECT_PRIORITIES, default: 'Medium' })
  priority: ProjectPriority;

  @Prop({ required: true })
  dueDate: Date;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'User' }], default: [] })
  memberIds: Types.ObjectId[];
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
