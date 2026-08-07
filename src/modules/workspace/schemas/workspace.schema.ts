import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type WorkspaceDocument = Workspace & Document;

@Schema({ timestamps: true })
export class Workspace {
  @Prop({ default: 'Bethy AI' }) name: string;
  @Prop({ default: 'bethy' }) slug: string;
  @Prop() logoUrl?: string;
  @Prop({ default: true }) allowInvites: boolean;
  @Prop({ default: false }) publicProjects: boolean;
}

export const WorkspaceSchema = SchemaFactory.createForClass(Workspace);
