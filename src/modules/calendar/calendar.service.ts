import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter } from 'mongoose';
import {
  CalendarEvent,
  CalendarEventDocument,
} from './schemas/calendar-event.schema';
import { CreateCalendarEventDto } from './dto/create-calendar-event.dto';
import { UpdateCalendarEventDto } from './dto/update-calendar-event.dto';

@Injectable()
export class CalendarService {
  constructor(
    @InjectModel(CalendarEvent.name)
    private calendarEventModel: Model<CalendarEventDocument>,
  ) {}

  findAll(
    filter: QueryFilter<CalendarEventDocument> = {},
  ): Promise<CalendarEventDocument[]> {
    return this.calendarEventModel.find(filter).sort({ date: 1 }).exec();
  }

  findAllInRange(range: {
    from?: string;
    to?: string;
  }): Promise<CalendarEventDocument[]> {
    const filter: QueryFilter<CalendarEventDocument> = {};
    if (range.from || range.to) {
      const date: { $gte?: Date; $lte?: Date } = {};
      if (range.from) date.$gte = new Date(range.from);
      if (range.to) date.$lte = new Date(range.to);
      filter.date = date;
    }
    return this.findAll(filter);
  }

  async findById(id: string): Promise<CalendarEventDocument> {
    const event = await this.calendarEventModel.findById(id).exec();
    if (!event) throw new NotFoundException('Calendar event not found');
    return event;
  }

  create(dto: CreateCalendarEventDto): Promise<CalendarEventDocument> {
    return this.calendarEventModel.create(dto);
  }

  async update(
    id: string,
    dto: UpdateCalendarEventDto,
  ): Promise<CalendarEventDocument> {
    const event = await this.calendarEventModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!event) throw new NotFoundException('Calendar event not found');
    return event;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.calendarEventModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException('Calendar event not found');
  }
}
