import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as jose from 'jose';
import { TokenService } from './token.service';
import { SessionService } from '../session/session.service';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';

describe('TokenService', () => {
  let service: TokenService;
  let sessionService: jest.Mocked<SessionService>;
  let privateKeyJwkJson: string;
  let testPublicKey: CryptoKey;

  const mockIdentity: NormalizedIdentity = {
    guid: 'test-guid-123',
    username: 'testuser',
    userType: 'Individual',
    displayName: 'Test User',
    email: 'test@example.com',
    authMethod: 'bceid-saml',
  };

  beforeAll(async () => {
    // Generate a test RSA key pair for use across tests
    // extractable: true is required to export the key as JWK in the test environment
    const { privateKey, publicKey } = await jose.generateKeyPair('RS256', {
      modulusLength: 2048,
      extractable: true,
    });
    const privateJwk = await jose.exportJWK(privateKey);
    privateKeyJwkJson = JSON.stringify(privateJwk);
    testPublicKey = publicKey;
  });

  beforeEach(async () => {
    sessionService = {
      storeOpaqueToken: jest.fn().mockResolvedValue(undefined),
      getSessionByOpaqueToken: jest.fn(),
      storeAuthorizationCode: jest.fn(),
      consumeAuthorizationCode: jest.fn(),
      getSession: jest.fn(),
      createSession: jest.fn(),
      destroySession: jest.fn(),
    } as unknown as jest.Mocked<SessionService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokenService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => {
              const config: Record<string, string | number> = {
                'jwt.privateKey': privateKeyJwkJson,
                'jwt.privateKeyPath': '',
                'jwt.issuer': 'https://auth-gateway.gov.bc.ca',
                'jwt.defaultLifetimeSeconds': 900,
                baseUrl: 'https://auth-gateway.gov.bc.ca',
              };
              return config[key];
            },
          },
        },
        {
          provide: SessionService,
          useValue: sessionService,
        },
      ],
    }).compile();

    service = module.get<TokenService>(TokenService);
    await service.onModuleInit();
  });

  describe('signJwt', () => {
    it('should sign a JWT with RS256', async () => {
      const jwt = await service.signJwt(
        mockIdentity,
        'session-123',
        'app-myss',
        900,
      );

      expect(typeof jwt).toBe('string');
      expect(jwt.split('.').length).toBe(3);

      // Verify using public key from JWKS
      const jwks = service.getJwks();
      const publicKey = await jose.importJWK(jwks.keys[0], 'RS256');
      const { payload } = await jose.jwtVerify(jwt, publicKey);

      expect(payload.sub).toBe('test-guid-123');
      expect((payload as Record<string, unknown>)['identity']).toMatchObject({
        guid: 'test-guid-123',
        username: 'testuser',
        user_type: 'Individual',
        display_name: 'Test User',
        email: 'test@example.com',
      });
      expect((payload as Record<string, unknown>)['auth_method']).toBe(
        'bceid-saml',
      );
      expect((payload as Record<string, unknown>)['session_id']).toBe(
        'session-123',
      );
      expect((payload as Record<string, unknown>)['app_id']).toBe('app-myss');
    });
  });

  describe('generateOpaqueToken', () => {
    it('should generate an opaque token', async () => {
      const token = await service.generateOpaqueToken('session-456', 900);

      expect(typeof token).toBe('string');
      expect(token.length).toBeGreaterThan(32);
      expect(sessionService.storeOpaqueToken).toHaveBeenCalledWith(
        expect.any(String),
        'session-456',
        900,
      );
    });
  });

  describe('getJwks', () => {
    it('should return JWKS with public key only (no private key material)', () => {
      const jwks = service.getJwks();

      expect(jwks.keys).toHaveLength(1);

      const key = jwks.keys[0];
      expect(key.kty).toBe('RSA');
      expect(key.use).toBe('sig');
      expect(key.alg).toBe('RS256');

      // No private key material
      expect(key.d).toBeUndefined();
      expect(key.p).toBeUndefined();
      expect(key.q).toBeUndefined();
      expect(key.dp).toBeUndefined();
      expect(key.dq).toBeUndefined();
      expect(key.qi).toBeUndefined();
    });
  });
});
