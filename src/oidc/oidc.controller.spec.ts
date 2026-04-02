import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OidcController } from './oidc.controller';
import { OidcService } from './oidc.service';
import { SessionService } from '../session/session.service';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { AuditService } from '../audit/audit.service';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { AppConfig } from '../app-registry/interfaces/app-config.interface';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';

// Mock global fetch
const mockFetch = jest.fn() as jest.MockedFunction<typeof fetch>;
global.fetch = mockFetch;

describe('OidcController', () => {
  let controller: OidcController;
  let oidcService: {
    generateAuthorizationUrl: jest.Mock;
    getTokenEndpoint: jest.Mock;
    getCallbackUrl: jest.Mock;
    getClientId: jest.Mock;
    getClientSecret: jest.Mock;
    validateIdToken: jest.Mock;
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
    authMethods: ['bcsc-oidc'],
    redirectUris: ['https://myss.gov.bc.ca/auth/callback'],
    logoutUris: ['https://myss.gov.bc.ca/logoff.html'],
    tokens: {
      jwtLifetimeSeconds: 900,
      refreshTokenLifetimeSeconds: 3600,
      issueOpaqueToken: true,
    },
  };

  const mockIdentity: NormalizedIdentity = {
    guid: 'bcsc-sub-123',
    username: 'bcsc-sub-123',
    userType: 'Individual',
    displayName: 'Jane Doe',
    email: 'jane@example.com',
    authMethod: 'bcsc-oidc',
    bcsc: { sub: 'bcsc-sub-123' },
  };

  beforeEach(async () => {
    oidcService = {
      generateAuthorizationUrl: jest
        .fn()
        .mockReturnValue(
          'https://keycloak.example.com/auth?state=state-456&code_challenge=abc',
        ),
      getTokenEndpoint: jest
        .fn()
        .mockReturnValue('https://keycloak.example.com/token'),
      getCallbackUrl: jest
        .fn()
        .mockReturnValue('https://auth-gw.gov.bc.ca/auth/oidc/callback'),
      getClientId: jest.fn().mockReturnValue('myss-oidc-client'),
      getClientSecret: jest.fn().mockReturnValue('secret-value'),
      validateIdToken: jest.fn().mockResolvedValue({
        sub: 'bcsc-sub-123',
        given_name: 'Jane',
        family_name: 'Doe',
        email: 'jane@example.com',
      }),
      normalizeIdentity: jest.fn().mockReturnValue(mockIdentity),
    };

    sessionService = {
      storeAuthState: jest.fn().mockResolvedValue('state-456'),
      consumeAuthState: jest.fn().mockResolvedValue({
        appId: 'myss',
        redirectUri: 'https://myss.gov.bc.ca/auth/callback',
        codeVerifier: 'test-code-verifier',
      }),
      createSession: jest.fn().mockResolvedValue({
        sessionId: 'session-def',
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

    mockFetch.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OidcController],
      providers: [
        { provide: OidcService, useValue: oidcService },
        { provide: SessionService, useValue: sessionService },
        { provide: AppRegistryService, useValue: appRegistryService },
        { provide: AuditService, useValue: auditService },
      ],
    })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<OidcController>(OidcController);
  });

  describe('login', () => {
    it('should redirect to Keycloak with correct state', async () => {
      const result = await controller.login(
        'myss',
        'https://myss.gov.bc.ca/auth/callback',
      );

      expect(result).toEqual({
        url: 'https://keycloak.example.com/auth?state=state-456&code_challenge=abc',
        statusCode: 302,
      });
      expect(sessionService.storeAuthState).toHaveBeenCalledWith(
        'myss',
        'https://myss.gov.bc.ca/auth/callback',
        expect.any(String), // codeVerifier
      );
      expect(oidcService.generateAuthorizationUrl).toHaveBeenCalledWith(
        'state-456',
        expect.any(String), // codeVerifier
      );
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
      correlationId: 'corr-456',
    } as unknown as import('express').Request;

    const redirectFn = jest.fn();
    const mockRes = {
      redirect: redirectFn,
    } as unknown as import('express').Response;

    beforeEach(() => {
      // Default: successful token exchange
      mockFetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          access_token: 'kc-access-token',
          id_token: 'kc-id-token',
          refresh_token: 'kc-refresh-token',
        }),
      } as unknown as globalThis.Response);
    });

    it('should validate ID token, create session, and redirect with auth code', async () => {
      await controller.callback('kc-code-123', 'state-456', mockReq, mockRes);

      expect(sessionService.consumeAuthState).toHaveBeenCalledWith('state-456');
      expect(mockFetch).toHaveBeenCalledWith(
        'https://keycloak.example.com/token',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(oidcService.validateIdToken).toHaveBeenCalledWith('kc-id-token');
      expect(oidcService.normalizeIdentity).toHaveBeenCalled();
      expect(sessionService.createSession).toHaveBeenCalledWith(
        'myss',
        mockIdentity,
        900,
      );
      expect(sessionService.storeAuthorizationCode).toHaveBeenCalledWith(
        expect.any(String),
        'session-def',
        'myss',
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'myss',
          action: 'oidc_callback',
          outcome: 'success',
        }),
      );
      expect(redirectFn).toHaveBeenCalledWith(
        expect.stringContaining('https://myss.gov.bc.ca/auth/callback?code='),
      );
    });

    it('should reject missing code', async () => {
      await expect(
        controller.callback('', 'state-456', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject missing state', async () => {
      await expect(
        controller.callback('kc-code-123', '', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject expired/invalid state', async () => {
      sessionService.consumeAuthState.mockResolvedValue(null);

      await expect(
        controller.callback('kc-code-123', 'expired-state', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject when codeVerifier is missing from auth state', async () => {
      sessionService.consumeAuthState.mockResolvedValue({
        appId: 'myss',
        redirectUri: 'https://myss.gov.bc.ca/auth/callback',
        codeVerifier: undefined,
      });

      await expect(
        controller.callback('kc-code-123', 'state-456', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject failed token exchange', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        json: jest.fn().mockResolvedValue({ error: 'invalid_grant' }),
      } as unknown as globalThis.Response);

      await expect(
        controller.callback('kc-code-123', 'state-456', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject token exchange network error', async () => {
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(
        controller.callback('kc-code-123', 'state-456', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);
    });

    it('should audit on ID token validation failure', async () => {
      oidcService.validateIdToken.mockRejectedValue(
        new Error('Invalid signature'),
      );

      await expect(
        controller.callback('kc-code-123', 'state-456', mockReq, mockRes),
      ).rejects.toThrow(BadRequestException);

      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'myss',
          action: 'oidc_callback',
          outcome: 'failure',
        }),
      );
    });
  });
});
