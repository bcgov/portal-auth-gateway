import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SamlController } from './saml.controller';
import { SamlService } from './saml.service';
import { SessionService } from '../session/session.service';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { AuditService } from '../audit/audit.service';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { AppConfig } from '../app-registry/interfaces/app-config.interface';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';

describe('SamlController', () => {
  let controller: SamlController;
  let samlService: {
    getLoginUrl: jest.Mock;
    validateAssertion: jest.Mock;
    normalizeIdentity: jest.Mock;
  };
  let sessionService: {
    storeAuthState: jest.Mock;
    consumeAuthState: jest.Mock;
    createSession: jest.Mock;
    storeAuthorizationCode: jest.Mock;
  };
  let appRegistryService: {
    getApp: jest.Mock;
    isValidRedirectUri: jest.Mock;
    isValidAuthMethod: jest.Mock;
  };
  let auditService: { log: jest.Mock };

  const mockAppConfig: AppConfig = {
    appId: 'myss',
    name: 'MySelfServe',
    description: 'Test app',
    integrationMode: 'sidecar',
    enabled: true,
    authMethods: ['bceid-saml'],
    redirectUris: ['https://myss.gov.bc.ca/auth/callback'],
    logoutUris: ['https://myss.gov.bc.ca/logoff.html'],
    tokens: {
      jwtLifetimeSeconds: 900,
      refreshTokenLifetimeSeconds: 3600,
      issueOpaqueToken: true,
    },
  };

  const mockIdentity: NormalizedIdentity = {
    guid: 'bceid-guid-123',
    username: 'testuser',
    userType: 'Individual',
    displayName: 'Test User',
    email: 'test@example.com',
    authMethod: 'bceid-saml',
    bceid: { type: 'Basic', businessGuid: null },
  };

  beforeEach(async () => {
    samlService = {
      getLoginUrl: jest
        .fn()
        .mockReturnValue('https://idp.example.com/sso?RelayState=state-123'),
      validateAssertion: jest.fn().mockResolvedValue({
        nameId: 'bceid-guid-123',
        nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
        attributes: {
          guid: 'bceid-guid-123',
          username: 'testuser',
          userType: 'Individual',
          displayName: 'Test User',
          email: 'test@example.com',
        },
      }),
      normalizeIdentity: jest.fn().mockReturnValue(mockIdentity),
    };

    sessionService = {
      storeAuthState: jest.fn().mockResolvedValue('state-123'),
      consumeAuthState: jest.fn().mockResolvedValue({
        appId: 'myss',
        redirectUri: 'https://myss.gov.bc.ca/auth/callback',
      }),
      createSession: jest.fn().mockResolvedValue({
        sessionId: 'session-abc',
        appId: 'myss',
        identity: mockIdentity,
        createdAt: 1000000,
        expiresAt: 1000900,
      }),
      storeAuthorizationCode: jest.fn().mockResolvedValue(undefined),
    };

    appRegistryService = {
      getApp: jest.fn().mockReturnValue(mockAppConfig),
      isValidRedirectUri: jest.fn().mockReturnValue(true),
      isValidAuthMethod: jest.fn().mockReturnValue(true),
    };

    auditService = {
      log: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SamlController],
      providers: [
        { provide: SamlService, useValue: samlService },
        { provide: SessionService, useValue: sessionService },
        { provide: AppRegistryService, useValue: appRegistryService },
        { provide: AuditService, useValue: auditService },
      ],
    })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<SamlController>(SamlController);
  });

  describe('login', () => {
    it('should redirect to IdP with correct stateId', async () => {
      const result = await controller.login(
        'myss',
        'https://myss.gov.bc.ca/auth/callback',
      );

      expect(result).toEqual({
        url: 'https://idp.example.com/sso?RelayState=state-123',
        statusCode: 302,
      });
      expect(sessionService.storeAuthState).toHaveBeenCalledWith(
        'myss',
        'https://myss.gov.bc.ca/auth/callback',
      );
      expect(samlService.getLoginUrl).toHaveBeenCalledWith('state-123');
    });

    it('should reject when app_id is missing', async () => {
      await expect(
        controller.login('', 'https://myss.gov.bc.ca/auth/callback'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject when redirect_uri is missing', async () => {
      await expect(controller.login('myss', '')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject unknown app', async () => {
      appRegistryService.getApp.mockReturnValue(undefined);

      await expect(
        controller.login('unknown', 'https://myss.gov.bc.ca/auth/callback'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject disabled app', async () => {
      appRegistryService.getApp.mockReturnValue({
        ...mockAppConfig,
        enabled: false,
      });

      await expect(
        controller.login('myss', 'https://myss.gov.bc.ca/auth/callback'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject unregistered redirect_uri', async () => {
      appRegistryService.isValidRedirectUri.mockReturnValue(false);

      await expect(
        controller.login('myss', 'https://evil.com/callback'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject disallowed auth method', async () => {
      appRegistryService.isValidAuthMethod.mockReturnValue(false);

      await expect(
        controller.login('myss', 'https://myss.gov.bc.ca/auth/callback'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('callback', () => {
    const mockReq = {
      headers: { 'user-agent': 'test-agent' },
      socket: { remoteAddress: '10.0.0.1' },
      correlationId: 'corr-123',
    } as unknown as import('express').Request;

    const redirectFn = jest.fn();
    const mockRes = {
      redirect: redirectFn,
    } as unknown as import('express').Response;

    it('should validate assertion, create session, and redirect with auth code', async () => {
      const body = {
        RelayState: 'state-123',
        SAMLResponse: 'base64-saml-response',
      };

      await controller.callback(body, mockReq, mockRes);

      expect(sessionService.consumeAuthState).toHaveBeenCalledWith('state-123');
      expect(samlService.validateAssertion).toHaveBeenCalledWith(
        'base64-saml-response',
      );
      expect(samlService.normalizeIdentity).toHaveBeenCalled();
      expect(sessionService.createSession).toHaveBeenCalledWith(
        'myss',
        mockIdentity,
        900,
      );
      expect(sessionService.storeAuthorizationCode).toHaveBeenCalledWith(
        expect.any(String),
        'session-abc',
        'myss',
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'myss',
          action: 'saml_callback',
          outcome: 'success',
        }),
      );
      expect(redirectFn).toHaveBeenCalledWith(
        expect.stringContaining('https://myss.gov.bc.ca/auth/callback?code='),
      );
    });

    it('should reject missing RelayState', async () => {
      const body = { SAMLResponse: 'base64-saml-response' };

      await expect(controller.callback(body, mockReq, mockRes)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject expired/invalid state', async () => {
      sessionService.consumeAuthState.mockResolvedValue(null);

      const body = {
        RelayState: 'expired-state',
        SAMLResponse: 'base64-saml-response',
      };

      await expect(controller.callback(body, mockReq, mockRes)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject missing SAMLResponse', async () => {
      const body = { RelayState: 'state-123' };

      await expect(controller.callback(body, mockReq, mockRes)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject when app is not found or disabled after state consumption', async () => {
      appRegistryService.getApp.mockReturnValue(undefined);

      const body = {
        RelayState: 'state-123',
        SAMLResponse: 'base64-saml-response',
      };

      await expect(controller.callback(body, mockReq, mockRes)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should audit on SAML validation failure', async () => {
      samlService.validateAssertion.mockRejectedValue(
        new Error('Signature mismatch'),
      );

      const body = {
        RelayState: 'state-123',
        SAMLResponse: 'bad-saml-response',
      };

      await expect(controller.callback(body, mockReq, mockRes)).rejects.toThrow(
        BadRequestException,
      );

      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'myss',
          action: 'saml_callback',
          outcome: 'failure',
          failureReason: 'Signature mismatch',
        }),
      );
    });
  });
});
