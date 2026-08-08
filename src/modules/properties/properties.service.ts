import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Property, PropertyDocument } from './schemas/property.schema';
import { CreatePropertyDto } from './dto/create-property.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class PropertiesService {
  constructor(
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
  ) {}

  findAll(search?: string): Promise<PropertyDocument[]> {
    const filter = search
      ? {
          $or: [
            { name: new RegExp(escapeRegExp(search), 'i') },
            { address: new RegExp(escapeRegExp(search), 'i') },
          ],
        }
      : {};
    return this.propertyModel.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findById(id: string): Promise<PropertyDocument> {
    const property = await this.propertyModel.findById(id).exec();
    if (!property) throw new NotFoundException(`Property ${id} not found`);
    return property;
  }

  create(dto: CreatePropertyDto): Promise<PropertyDocument> {
    return this.propertyModel.create(dto);
  }

  async update(id: string, dto: UpdatePropertyDto): Promise<PropertyDocument> {
    const updated = await this.propertyModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!updated) throw new NotFoundException(`Property ${id} not found`);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.propertyModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException(`Property ${id} not found`);
  }
}
