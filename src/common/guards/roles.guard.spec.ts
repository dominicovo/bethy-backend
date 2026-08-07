import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { Role } from '../enums/role.enum';

describe('RolesGuard', () => {
  const makeContext = (role: Role): ExecutionContext =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      getHandler: () => {},
      getClass: () => {},
    }) as unknown as ExecutionContext;

  it('allows access when user role is in the required list', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([Role.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext(Role.ADMIN))).toBe(true);
  });

  it('denies access when user role is not in the required list', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([Role.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext(Role.MEMBER))).toThrow(
      ForbiddenException,
    );
  });

  it('allows access when no roles are required', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext(Role.MEMBER))).toBe(true);
  });

  it('calls getAllAndOverride with the ROLES_KEY metadata key', () => {
    const getAllAndOverride = jest.fn().mockReturnValue(undefined);
    const reflector = { getAllAndOverride } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    guard.canActivate(makeContext(Role.MEMBER));
    expect(getAllAndOverride).toHaveBeenCalledWith('roles', expect.any(Array));
  });
});
