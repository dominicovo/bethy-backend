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
import { MatchTradespersonDto } from './dto/match-tradesperson.dto';
import { CompleteMaintenanceDto } from './dto/complete-maintenance.dto';
import {
  Property,
  PropertyDocument,
} from '../properties/schemas/property.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { InvalidStatusTransitionException } from '../../common/exceptions/invalid-status-transition.exception';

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

  /**
   * Guards a transition method against firing from the wrong current status.
   *
   * Note: this checks the *exact* required predecessor for the calling
   * action, not just "is `to` somewhere in the legal list for `current`".
   * Several actions target the same status from different origins (e.g.
   * both `startScouting` and `decline` move a request into SCOUTING), so a
   * shared current->[targets] matrix would let one action's legal target
   * leak into another action that happens to share it.
   */
  private assertStatus(
    request: MaintenanceRequestDocument,
    expectedCurrent: MaintenanceStatus,
    target: MaintenanceStatus,
  ): void {
    if (request.status !== expectedCurrent) {
      throw new InvalidStatusTransitionException(request.status, target);
    }
  }

  async startScouting(id: string): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    this.assertStatus(
      request,
      MaintenanceStatus.REPORTED,
      MaintenanceStatus.SCOUTING,
    );
    request.status = MaintenanceStatus.SCOUTING;
    request.timeline.push({
      actor: 'manager',
      message: 'Sourcing a tradesperson',
      at: new Date(),
    });
    return request.save();
  }

  async matchTradesperson(
    id: string,
    dto: MatchTradespersonDto,
  ): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    this.assertStatus(
      request,
      MaintenanceStatus.SCOUTING,
      MaintenanceStatus.AWAITING_APPROVAL,
    );
    const tradesperson = await this.tradespersonModel
      .findById(dto.tradespersonId)
      .exec();
    if (!tradesperson) throw new NotFoundException('Tradesperson not found');

    request.status = MaintenanceStatus.AWAITING_APPROVAL;
    request.tradespersonId = tradesperson._id;
    request.scheduledAt = new Date(dto.scheduledAt);
    request.feeEstimate = dto.feeEstimate;
    request.timeline.push({
      actor: 'agent',
      message: `Matched with ${tradesperson.name}, scheduled for ${dto.scheduledAt}`,
      at: new Date(),
    });
    return request.save();
  }

  async approve(id: string): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    this.assertStatus(
      request,
      MaintenanceStatus.AWAITING_APPROVAL,
      MaintenanceStatus.IN_PROGRESS,
    );
    request.status = MaintenanceStatus.IN_PROGRESS;
    request.approvedAt = new Date();
    request.timeline.push({
      actor: 'manager',
      message: 'Approved — work in progress',
      at: new Date(),
    });
    return request.save();
  }

  async decline(id: string): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    this.assertStatus(
      request,
      MaintenanceStatus.AWAITING_APPROVAL,
      MaintenanceStatus.SCOUTING,
    );
    request.status = MaintenanceStatus.SCOUTING;
    request.tradespersonId = undefined;
    request.scheduledAt = undefined;
    request.feeEstimate = undefined;
    request.timeline.push({
      actor: 'manager',
      message: 'Declined match — back to sourcing',
      at: new Date(),
    });
    return request.save();
  }

  async complete(
    id: string,
    dto: CompleteMaintenanceDto,
  ): Promise<MaintenanceRequestDocument> {
    const request = await this.findById(id);
    this.assertStatus(
      request,
      MaintenanceStatus.IN_PROGRESS,
      MaintenanceStatus.COMPLETED,
    );
    request.status = MaintenanceStatus.COMPLETED;
    request.completedAt = new Date();
    request.verificationNote = dto.verificationNote;
    request.timeline.push({
      actor: 'manager',
      message: 'Marked complete',
      at: new Date(),
    });
    return request.save();
  }
}
