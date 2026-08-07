import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  it('bypasses auth for @Public() routes', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(true),
    } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    const context = {
      getHandler: () => {},
      getClass: () => {},
    } as unknown as ExecutionContext;
    expect(guard.canActivate(context)).toBe(true);
  });

  it('checks the IS_PUBLIC_KEY metadata key on handler and class', () => {
    const getAllAndOverride = jest.fn().mockReturnValue(true);
    const reflector = { getAllAndOverride } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    const handler = () => {};
    const klass = class {};
    const context = {
      getHandler: () => handler,
      getClass: () => klass,
    } as unknown as ExecutionContext;
    void guard.canActivate(context);
    expect(getAllAndOverride).toHaveBeenCalledWith('isPublic', [
      handler,
      klass,
    ]);
  });

  it('delegates to the passport AuthGuard when the route is not public', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);

    // The passport mixin's own canActivate lives one level up the prototype
    // chain from JwtAuthGuard.prototype; stub it out so this stays a unit
    // test of JwtAuthGuard's own public-route check, not an integration test
    // of passport-jwt authentication. `this: void` tells the unbound-method
    // rule this is a plain function reference, not a `this`-dependent method.
    interface CanActivateLike {
      canActivate(this: void, context: ExecutionContext): unknown;
    }
    const authGuardProto = Object.getPrototypeOf(
      Object.getPrototypeOf(guard) as object,
    ) as CanActivateLike;
    const superCanActivateSpy = jest
      .spyOn(authGuardProto, 'canActivate')
      .mockReturnValue(true);
    const context = {
      getHandler: () => {},
      getClass: () => {},
    } as unknown as ExecutionContext;

    expect(guard.canActivate(context)).toBe(true);
    expect(superCanActivateSpy).toHaveBeenCalledWith(context);

    superCanActivateSpy.mockRestore();
  });
});
