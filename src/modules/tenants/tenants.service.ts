import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from './schemas/tenant.schema';
import {
  Property,
  PropertyDocument,
} from '../properties/schemas/property.schema';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class TenantsService {
  constructor(
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
  ) {}

  findAll(search?: string): Promise<TenantDocument[]> {
    const filter = search
      ? {
          $or: [
            { name: new RegExp(escapeRegExp(search), 'i') },
            { email: new RegExp(escapeRegExp(search), 'i') },
          ],
        }
      : {};
    return this.tenantModel.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findById(id: string): Promise<TenantDocument> {
    const tenant = await this.tenantModel
      .findById(id)
      .populate('propertyId')
      .exec();
    if (!tenant) throw new NotFoundException(`Tenant ${id} not found`);
    return tenant;
  }

  private async assertPropertyAndUnitExist(
    propertyId: string,
    unitId: string,
  ): Promise<void> {
    const property = await this.propertyModel.findById(propertyId).exec();
    if (!property)
      throw new NotFoundException(`Property ${propertyId} not found`);
    if (!property.units.id(unitId)) {
      throw new NotFoundException(
        `Unit ${unitId} not found on property ${propertyId}`,
      );
    }
  }

  async create(dto: CreateTenantDto): Promise<TenantDocument> {
    await this.assertPropertyAndUnitExist(dto.propertyId, dto.unitId);
    return this.tenantModel.create(dto);
  }

  async update(id: string, dto: UpdateTenantDto): Promise<TenantDocument> {
    if (dto.propertyId || dto.unitId) {
      // Deliberately unpopulated: findById() populates propertyId into a full
      // Property document, whose .toString() does not yield the id (it
      // delegates to Document#inspect()). Reading the raw ref here keeps
      // propertyId/unitId as real ObjectIds so .toString() works correctly
      // when only one of the two is being changed.
      const current = await this.tenantModel.findById(id).exec();
      if (!current) throw new NotFoundException(`Tenant ${id} not found`);
      const propertyId = dto.propertyId ?? current.propertyId.toString();
      const unitId = dto.unitId ?? current.unitId.toString();
      await this.assertPropertyAndUnitExist(propertyId, unitId);
    }
    const updated = await this.tenantModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!updated) throw new NotFoundException(`Tenant ${id} not found`);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.tenantModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException(`Tenant ${id} not found`);
  }
}
