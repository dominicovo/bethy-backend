import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Task, TaskDocument } from './schemas/task.schema';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

@Injectable()
export class TaskService {
  constructor(@InjectModel(Task.name) private taskModel: Model<TaskDocument>) {}

  findAllForProject(projectId: string): Promise<TaskDocument[]> {
    return this.taskModel.find({ projectId }).sort({ createdAt: 1 }).exec();
  }

  create(projectId: string, dto: CreateTaskDto): Promise<TaskDocument> {
    return this.taskModel.create({ ...dto, projectId });
  }

  async update(
    projectId: string,
    taskId: string,
    dto: UpdateTaskDto,
  ): Promise<TaskDocument> {
    const task = await this.taskModel
      .findOneAndUpdate({ _id: taskId, projectId }, dto, { new: true })
      .exec();
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  async remove(projectId: string, taskId: string): Promise<void> {
    const deleted = await this.taskModel
      .findOneAndDelete({ _id: taskId, projectId })
      .exec();
    if (!deleted) throw new NotFoundException('Task not found');
  }
}
