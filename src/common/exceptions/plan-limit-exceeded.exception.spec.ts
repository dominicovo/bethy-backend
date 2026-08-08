import { HttpStatus } from '@nestjs/common';
import { PlanLimitExceededException } from './plan-limit-exceeded.exception';

describe('PlanLimitExceededException', () => {
  it('maps to HTTP 409 Conflict', () => {
    const exception = new PlanLimitExceededException('Cap exceeded');
    expect(exception.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(exception.message).toBe('Cap exceeded');
  });
});
