import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { SamlService } from './saml.service';
import { ReplayPreventionService } from '../security/replay-prevention.service';
import { SamlIdentity } from './interfaces/saml-identity.interface';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';

describe('SamlService', () => {
  let service: SamlService;
  let replayPreventionService: jest.Mocked<ReplayPreventionService>;

  const mockConfigService = {
    get: jest.fn((key: string) => {
      const config: Record<string, string> = {
        'saml.spEntityId': 'https://auth-gateway.gov.bc.ca/saml/metadata',
        'saml.spAcsUrl': 'https://auth-gateway.gov.bc.ca/auth/saml/callback',
        'saml.idpSsoUrl': 'https://idp.example.gov.bc.ca/idp/saml2/sso',
        'saml.idpEntityId': 'https://idp.example.gov.bc.ca',
        'saml.idpCert': 'MOCK_CERT',
      };
      return config[key];
    }),
  };

  beforeEach(async () => {
    replayPreventionService = {
      isReplay: jest.fn().mockResolvedValue(false),
      recordAssertion: jest.fn().mockResolvedValue(undefined),
      cleanExpired: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<ReplayPreventionService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SamlService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: ReplayPreventionService, useValue: replayPreventionService },
      ],
    }).compile();

    service = module.get<SamlService>(SamlService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('normalizeIdentity', () => {
    it('should normalize BCeID Basic identity', () => {
      const samlIdentity: SamlIdentity = {
        nameId: 'testuser@bceid',
        nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
        attributes: {
          guid: 'basic-guid-abc123',
          username: 'basicuser',
          userType: 'Individual',
          displayName: 'Basic User',
          email: 'basicuser@example.com',
        },
      };

      const result: NormalizedIdentity =
        service.normalizeIdentity(samlIdentity);

      expect(result.guid).toBe('basic-guid-abc123');
      expect(result.username).toBe('basicuser');
      expect(result.userType).toBe('Individual');
      expect(result.displayName).toBe('Basic User');
      expect(result.email).toBe('basicuser@example.com');
      expect(result.authMethod).toBe('bceid-saml');
      expect(result.bceid).toBeDefined();
      expect(result.bceid?.type).toBe('Basic');
      expect(result.bceid?.businessGuid).toBeNull();
    });

    it('should normalize BCeID Business identity with business GUID', () => {
      const samlIdentity: SamlIdentity = {
        nameId: 'bizuser@bceid',
        nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
        attributes: {
          guid: 'business-guid-xyz789',
          username: 'bizuser',
          userType: 'Business',
          displayName: 'Business User',
          email: 'bizuser@example.com',
          businessGuid: 'biz-guid-001',
        },
      };

      const result: NormalizedIdentity =
        service.normalizeIdentity(samlIdentity);

      expect(result.guid).toBe('business-guid-xyz789');
      expect(result.username).toBe('bizuser');
      expect(result.userType).toBe('Business');
      expect(result.displayName).toBe('Business User');
      expect(result.email).toBe('bizuser@example.com');
      expect(result.authMethod).toBe('bceid-saml');
      expect(result.bceid).toBeDefined();
      expect(result.bceid?.type).toBe('Business');
      expect(result.bceid?.businessGuid).toBe('biz-guid-001');
    });
  });
});
