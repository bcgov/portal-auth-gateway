import * as path from 'path';
import * as bcrypt from 'bcrypt';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AppRegistryService } from './app-registry.service';

// Path to the real apps.yaml at project root
const APPS_YAML_PATH = path.resolve(__dirname, '../..', 'config/apps.yaml');

describe('AppRegistryService', () => {
  let service: AppRegistryService;

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'appRegistry.configPath') return APPS_YAML_PATH;
      return undefined;
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AppRegistryService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<AppRegistryService>(AppRegistryService);
    // Trigger OnModuleInit manually since compile() does not call lifecycle hooks by default
    service.onModuleInit();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should load apps from YAML config', () => {
    const app = service.getApp('myss-legacy');
    expect(app).toBeDefined();
    expect(app?.appId).toBe('myss-legacy');
    expect(app?.name).toBe('MySelfServe');
    expect(app?.integrationMode).toBe('sidecar');
    expect(app?.enabled).toBe(true);
    expect(app?.authMethods).toContain('bceid-saml');
    expect(app?.authMethods).toContain('bcsc-oidc');
    expect(app?.tokens.jwtLifetimeSeconds).toBe(900);
    expect(app?.tokens.issueOpaqueToken).toBe(true);
    expect(app?.sidecar?.headerProfile).toBe('siteminder-compat');
    expect(app?.sidecar?.cacheIntrospectSeconds).toBe(30);
    expect(app?.rateLimits?.introspectPerMinute).toBe(2000);
  });

  it('should return undefined for unknown app', () => {
    const app = service.getApp('non-existent-app');
    expect(app).toBeUndefined();
  });

  it('should validate redirect URI against registered URIs', () => {
    // Valid URI
    expect(
      service.isValidRedirectUri(
        'myss-legacy',
        'http://localhost:64649/Auth/Login/',
      ),
    ).toBe(true);

    // Invalid URI — not registered
    expect(
      service.isValidRedirectUri(
        'myss-legacy',
        'http://evil.example.com/callback',
      ),
    ).toBe(false);

    // Unknown app → false
    expect(
      service.isValidRedirectUri(
        'unknown-app',
        'http://localhost:64649/Auth/Login/',
      ),
    ).toBe(false);
  });

  it('should validate auth method against registered methods', () => {
    // Valid method
    expect(service.isValidAuthMethod('myss-legacy', 'bceid-saml')).toBe(true);
    expect(service.isValidAuthMethod('myss-legacy', 'bcsc-oidc')).toBe(true);

    // Invalid method
    expect(service.isValidAuthMethod('myss-legacy', 'local-password')).toBe(
      false,
    );

    // Unknown app → false
    expect(service.isValidAuthMethod('unknown-app', 'bceid-saml')).toBe(false);
  });

  it('should validate client credentials — wrong secret returns false', async () => {
    // Store a hash for test-app
    const correctSecret = 'super-secret-value';
    const hash = await bcrypt.hash(correctSecret, 10);
    service.setClientSecretHash('test-app', hash);

    // Correct secret → true
    expect(
      await service.validateClientCredentials('test-app', correctSecret),
    ).toBe(true);

    // Wrong secret → false
    expect(
      await service.validateClientCredentials('test-app', 'wrong-secret'),
    ).toBe(false);

    // App with no hash set → false
    expect(
      await service.validateClientCredentials('myss-legacy', correctSecret),
    ).toBe(false);

    // Unknown app → false
    expect(
      await service.validateClientCredentials('unknown-app', correctSecret),
    ).toBe(false);
  });
});
