import { BadRequestException } from '@nestjs/common';

export class InvalidStatusTransitionException extends BadRequestException {
  constructor(from: string, to: string) {
    super(`Cannot transition maintenance request from ${from} to ${to}`);
  }
}
