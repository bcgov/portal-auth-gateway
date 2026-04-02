import { createHash } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { OidcService } from './oidc.service';
import { OidcClaims } from './interfaces/oidc-identity.interface';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';

describe('OidcService', () => {
  let service: OidcService;

  const mockConfigService = {
    get: jest.fn((key: string) => {
      const config: Record<string, string> = {
        'oidc.issuer': 'https://loginproxy.gov.bc.ca/auth/realms/standard',
        'oidc.clientId': 'myss-auth-gateway',
        'oidc.clientSecret': 'test-secret',
        'oidc.callbackUrl': 'https://auth-gateway.gov.bc.ca/auth/oidc/callback',
        'oidc.scope': 'openid profile email',
      };
      return config[key];
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OidcService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<OidcService>(OidcService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('normalizeIdentity', () => {
    it('should normalize BCSC identity from OIDC claims', () => {
      const claims: OidcClaims = {
        sub: 'bcsc-sub-abc123',
        given_name: 'Jane',
        family_name: 'Doe',
        display_name: 'Jane Doe',
        email: 'jane.doe@example.com',
        email_verified: true,
      };

      const result: NormalizedIdentity = service.normalizeIdentity(claims);

      expect(result.guid).toBe('bcsc-sub-abc123');
      expect(result.displayName).toBe('Jane Doe');
      expect(result.authMethod).toBe('bcsc-oidc');
      expect(result.bcsc).toBeDefined();
      expect(result.bcsc?.sub).toBe('bcsc-sub-abc123');
      expect(result.bceid).toBeUndefined();
      expect(result.userType).toBe('Individual');
      expect(result.email).toBe('jane.doe@example.com');
    });

    it('should handle missing display name by combining given and family name', () => {
      const claims: OidcClaims = {
        sub: 'bcsc-sub-xyz789',
        given_name: 'John',
        family_name: 'Smith',
      };

      const result: NormalizedIdentity = service.normalizeIdentity(claims);

      expect(result.displayName).toBe('John Smith');
      expect(result.guid).toBe('bcsc-sub-xyz789');
      expect(result.bcsc?.sub).toBe('bcsc-sub-xyz789');
    });
  });

  describe('generateAuthorizationUrl', () => {
    it('should generate authorization URL with PKCE using provided stateId and codeVerifier', () => {
      const stateId = 'test-state-id-uuid';
      const codeVerifier = 'test-code-verifier-base64url';

      const url = service.generateAuthorizationUrl(stateId, codeVerifier);

      expect(url).toContain(
        'https://loginproxy.gov.bc.ca/auth/realms/standard',
      );
      expect(url).toContain('/protocol/openid-connect/auth');

      const parsed = new URL(url);
      expect(parsed.searchParams.get('state')).toBe(stateId);
      expect(parsed.searchParams.get('response_type')).toBe('code');
      expect(parsed.searchParams.get('client_id')).toBe('myss-auth-gateway');
      expect(parsed.searchParams.get('redirect_uri')).toBe(
        'https://auth-gateway.gov.bc.ca/auth/oidc/callback',
      );
      expect(parsed.searchParams.get('scope')).toBe('openid profile email');
      expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');

      // Verify the code_challenge is the SHA-256 hash of the codeVerifier
      const expectedChallenge = createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');
      expect(parsed.searchParams.get('code_challenge')).toBe(expectedChallenge);
    });

    it('should return a string URL (not an object)', () => {
      const result = service.generateAuthorizationUrl(
        'state-123',
        'verifier-456',
      );
      expect(typeof result).toBe('string');
      expect(() => new URL(result)).not.toThrow();
    });
  });
});
