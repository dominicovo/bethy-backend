import { ConflictException } from '@nestjs/common';

export class PropertyHasTenantsException extends ConflictException {
  constructor(propertyId: string) {
    super(
      `Property ${propertyId} cannot be deleted while tenants are still linked to it`,
    );
  }
}
