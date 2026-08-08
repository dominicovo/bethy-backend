import { ConflictException } from '@nestjs/common';

export class PlanLimitExceededException extends ConflictException {
  constructor(message: string) {
    super(message);
  }
}
