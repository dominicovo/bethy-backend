import {
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Property, PropertyDocument } from './schemas/property.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { CreatePropertyDto } from './dto/create-property.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';
import { PropertyHasTenantsException } from '../../common/exceptions/property-has-tenants.exception';
import { BillingLimitsService } from '../billing/billing-limits.service';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class PropertiesService {
  constructor(
    @InjectModel(Property.name) private propertyModel: Model<PropertyDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @Inject(forwardRef(() => BillingLimitsService))
    private billingLimitsService: BillingLimitsService,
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

  async create(dto: CreatePropertyDto): Promise<PropertyDocument> {
    await this.billingLimitsService.checkUnitCap(dto.units?.length ?? 0);
    return this.propertyModel.create(dto);
  }

  async update(id: string, dto: UpdatePropertyDto): Promise<PropertyDocument> {
    if (dto.units) {
      const current = await this.findById(id);
      const additional = dto.units.length - current.units.length;
      if (additional > 0) {
        await this.billingLimitsService.checkUnitCap(additional);
      }
    }

    const updated = await this.propertyModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!updated) throw new NotFoundException(`Property ${id} not found`);
    return updated;
  }

  async findTenantsForProperty(id: string): Promise<TenantDocument[]> {
    await this.findById(id);
    return this.tenantModel.find({ propertyId: id }).exec();
  }

  async remove(id: string): Promise<void> {
    await this.findById(id);
    const tenantCount = await this.tenantModel
      .countDocuments({ propertyId: id })
      .exec();
    if (tenantCount > 0) throw new PropertyHasTenantsException(id);
    await this.propertyModel.findByIdAndDelete(id).exec();
  }

  async countUnits(): Promise<number> {
    const result: Array<{ total: number }> = await this.propertyModel.aggregate(
      [
        { $project: { unitCount: { $size: { $ifNull: ['$units', []] } } } },
        { $group: { _id: null, total: { $sum: '$unitCount' } } },
      ],
    );
    return result[0]?.total ?? 0;
  }
}
