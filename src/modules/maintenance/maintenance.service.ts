import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter } from 'mongoose';
import {
  MaintenanceRequest,
  MaintenanceRequestDocument,
  MaintenanceStatus,
} from './schemas/maintenance-request.schema';
import {
  Tradesperson,
  TradespersonDocument,
} from './schemas/tradesperson.schema';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { ListMaintenanceQueryDto } from './dto/list-maintenance-query.dto';
import {
  Property,
  PropertyDocument,
} from '../properties/schemas/property.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';

@Injectable()
export class MaintenanceService {
  constructor(
    @InjectModel(MaintenanceRequest.name)
    private requestModel: Model<MaintenanceRequestDocument>,
    @InjectModel(Tradesperson.name)
    private tradespersonModel: Model<TradespersonDocument>,
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
  ) {}

  list(query: ListMaintenanceQueryDto): Promise<MaintenanceRequestDocument[]> {
    const filter: QueryFilter<MaintenanceRequestDocument> = {};
    if (query.status) filter.status = query.status;
    if (query.propertyId) filter.propertyId = query.propertyId;
    if (query.tenantId) filter.tenantId = query.tenantId;
    return this.requestModel.find(filter).sort({ reportedAt: -1 }).exec();
  }

  async findById(id: string): Promise<MaintenanceRequestDocument> {
    const request = await this.requestModel.findById(id).exec();
    if (!request) throw new NotFoundException('Maintenance request not found');
    return request;
  }

  async create(
    dto: CreateMaintenanceRequestDto,
  ): Promise<MaintenanceRequestDocument> {
    const property = await this.propertyModel.findById(dto.propertyId).exec();
    if (!property) throw new NotFoundException('Property not found');
    const tenant = await this.tenantModel.findById(dto.tenantId).exec();
    if (!tenant) throw new NotFoundException('Tenant not found');

    return this.requestModel.create({
      ...dto,
      status: MaintenanceStatus.REPORTED,
      photos: [],
      reportedAt: new Date(),
      timeline: [
        { actor: 'tenant', message: `Reported: ${dto.title}`, at: new Date() },
      ],
    });
  }

  async update(
    id: string,
    dto: UpdateMaintenanceRequestDto,
  ): Promise<MaintenanceRequestDocument> {
    const request = await this.requestModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!request) throw new NotFoundException('Maintenance request not found');
    return request;
  }

  async remove(id: string): Promise<void> {
    const result = await this.requestModel.findByIdAndDelete(id).exec();
    if (!result) throw new NotFoundException('Maintenance request not found');
  }

  async addPhoto(id: string, url: string): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    request.photos.push(url);
    return request.save();
  }
}
