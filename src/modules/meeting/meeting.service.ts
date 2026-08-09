import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter } from 'mongoose';
import { Meeting, MeetingDocument } from './schemas/meeting.schema';
import { CreateMeetingDto } from './dto/create-meeting.dto';
import { ListMeetingsDto } from './dto/list-meetings.dto';

@Injectable()
export class MeetingService {
  constructor(
    @InjectModel(Meeting.name) private meetingModel: Model<MeetingDocument>,
  ) {}

  findAll(filter: ListMeetingsDto): Promise<MeetingDocument[]> {
    const query: QueryFilter<MeetingDocument> = {};
    if (filter.status) query.status = filter.status;
    if (filter.search) {
      query.$or = [
        { title: { $regex: filter.search, $options: 'i' } },
        { description: { $regex: filter.search, $options: 'i' } },
      ];
    }
    return this.meetingModel.find(query).sort({ date: 1 }).exec();
  }

  async findById(id: string): Promise<MeetingDocument> {
    const meeting = await this.meetingModel.findById(id).exec();
    if (!meeting) throw new NotFoundException('Meeting not found');
    return meeting;
  }

  create(hostId: string, dto: CreateMeetingDto): Promise<MeetingDocument> {
    return this.meetingModel.create({ ...dto, hostId, status: 'upcoming' });
  }
}
