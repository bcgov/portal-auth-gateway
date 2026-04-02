import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ClientAuthGuard } from './client-auth.guard';
import { AppRegistryService } from '../app-registry/app-registry.service';

const createMockContext = (
  authHeader: string | undefined,
): ExecutionContext => {
  const request = {
    headers: { authorization: authHeader },
    clientId: undefined as string | undefined,
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
};

const encodeBasic = (clientId: string, secret: string): string =>
  'Basic ' + Buffer.from(`${clientId}:${secret}`).toString('base64');

describe('ClientAuthGuard', () => {
  let guard: ClientAuthGuard;
  let appRegistry: jest.Mocked<AppRegistryService>;

  beforeEach(() => {
    appRegistry = {
      getApp: jest.fn(),
      validateClientCredentials: jest.fn(),
    } as unknown as jest.Mocked<AppRegistryService>;

    guard = new ClientAuthGuard(appRegistry);
  });

  it('should allow valid client credentials', async () => {
    appRegistry.getApp.mockReturnValue({
      appId: 'my-app',
      name: 'My App',
      description: 'Test',
      integrationMode: 'jwt-direct',
      enabled: true,
      authMethods: ['saml'],
      redirectUris: [],
      logoutUris: [],
      tokens: {
        jwtLifetimeSeconds: 3600,
        refreshTokenLifetimeSeconds: 86400,
        issueOpaqueToken: false,
      },
    });
    appRegistry.validateClientCredentials.mockResolvedValue(true);

    const ctx = createMockContext(encodeBasic('my-app', 'supersecret'));
    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    const req = ctx.switchToHttp().getRequest<{ clientId?: string }>();
    expect(req.clientId).toBe('my-app');
  });

  it('should reject missing authorization header', async () => {
    const ctx = createMockContext(undefined);
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should reject invalid credentials', async () => {
    appRegistry.getApp.mockReturnValue({
      appId: 'my-app',
      name: 'My App',
      description: 'Test',
      integrationMode: 'jwt-direct',
      enabled: true,
      authMethods: ['saml'],
      redirectUris: [],
      logoutUris: [],
      tokens: {
        jwtLifetimeSeconds: 3600,
        refreshTokenLifetimeSeconds: 86400,
        issueOpaqueToken: false,
      },
    });
    appRegistry.validateClientCredentials.mockResolvedValue(false);

    const ctx = createMockContext(encodeBasic('my-app', 'wrongsecret'));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should reject disabled apps', async () => {
    appRegistry.getApp.mockReturnValue({
      appId: 'my-app',
      name: 'My App',
      description: 'Test',
      integrationMode: 'jwt-direct',
      enabled: false,
      authMethods: ['saml'],
      redirectUris: [],
      logoutUris: [],
      tokens: {
        jwtLifetimeSeconds: 3600,
        refreshTokenLifetimeSeconds: 86400,
        issueOpaqueToken: false,
      },
    });

    const ctx = createMockContext(encodeBasic('my-app', 'supersecret'));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });
});
