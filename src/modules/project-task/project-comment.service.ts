import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ProjectComment,
  ProjectCommentDocument,
} from './schemas/project-comment.schema';
import { CreateCommentDto } from './dto/create-comment.dto';

@Injectable()
export class ProjectCommentService {
  constructor(
    @InjectModel(ProjectComment.name)
    private commentModel: Model<ProjectCommentDocument>,
  ) {}

  findAllForProject(projectId: string): Promise<ProjectCommentDocument[]> {
    return this.commentModel.find({ projectId }).sort({ createdAt: 1 }).exec();
  }

  create(
    projectId: string,
    authorId: string,
    dto: CreateCommentDto,
  ): Promise<ProjectCommentDocument> {
    return this.commentModel.create({ ...dto, projectId, authorId });
  }
}
