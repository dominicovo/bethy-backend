import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Project, ProjectSchema } from './schemas/project.schema';
import { Task, TaskSchema } from './schemas/task.schema';
import {
  ProjectComment,
  ProjectCommentSchema,
} from './schemas/project-comment.schema';
import { ProjectService } from './project.service';
import { TaskService } from './task.service';
import { ProjectCommentService } from './project-comment.service';
import { ProjectController } from './project.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Task.name, schema: TaskSchema },
      { name: ProjectComment.name, schema: ProjectCommentSchema },
    ]),
  ],
  providers: [ProjectService, TaskService, ProjectCommentService],
  controllers: [ProjectController],
  exports: [ProjectService],
})
export class ProjectTaskModule {}
