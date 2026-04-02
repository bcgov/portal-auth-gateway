import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { TokenController } from './token.controller';
import { TokenService } from './token.service';
import { SessionService } from '../session/session.service';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { ClientAuthGuard } from '../security/client-auth.guard';
import { AppConfig } from '../app-registry/interfaces/app-config.interface';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import type { Request } from 'express';

describe('TokenController', () => {
  let controller: TokenController;
  let tokenService: { signJwt: jest.Mock; generateOpaqueToken: jest.Mock };
  let sessionService: {
    consumeAuthorizationCode: jest.Mock;
    getSession: jest.Mock;
  };
  let appRegistryService: { getApp: jest.Mock };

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
    guid: 'test-guid',
    username: 'testuser',
    userType: 'Individual',
    displayName: 'Test User',
    email: 'test@example.com',
    authMethod: 'bceid-saml',
  };

  const mockReq = { clientId: 'myss' } as Request & { clientId: string };

  beforeEach(async () => {
    tokenService = {
      signJwt: jest.fn().mockResolvedValue('signed-jwt-token'),
      generateOpaqueToken: jest.fn().mockResolvedValue('opaque-token-hex'),
    };

    sessionService = {
      consumeAuthorizationCode: jest.fn().mockResolvedValue({
        sessionId: 'session-abc',
        appId: 'myss',
      }),
      getSession: jest.fn().mockResolvedValue({
        sessionId: 'session-abc',
        appId: 'myss',
        identity: mockIdentity,
        createdAt: 1000000,
        expiresAt: 1000900,
      }),
    };

    appRegistryService = {
      getApp: jest.fn().mockReturnValue(mockAppConfig),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TokenController],
      providers: [
        { provide: TokenService, useValue: tokenService },
        { provide: SessionService, useValue: sessionService },
        { provide: AppRegistryService, useValue: appRegistryService },
      ],
    })
      .overrideGuard(ClientAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<TokenController>(TokenController);
  });

  describe('token (authorization_code grant)', () => {
    it('should exchange auth code for JWT and opaque token', async () => {
      const result = await controller.token(mockReq, {
        grant_type: 'authorization_code',
        code: 'auth-code-123',
      });

      expect(result).toEqual({
        access_token: 'signed-jwt-token',
        token_type: 'Bearer',
        expires_in: 900,
        opaque_token: 'opaque-token-hex',
      });

      expect(sessionService.consumeAuthorizationCode).toHaveBeenCalledWith(
        'auth-code-123',
      );
      expect(tokenService.signJwt).toHaveBeenCalledWith(
        mockIdentity,
        'session-abc',
        'myss',
        900,
      );
      expect(tokenService.generateOpaqueToken).toHaveBeenCalledWith(
        'session-abc',
        900,
      );
    });

    it('should not include opaque_token when issueOpaqueToken is false', async () => {
      appRegistryService.getApp.mockReturnValue({
        ...mockAppConfig,
        tokens: { ...mockAppConfig.tokens, issueOpaqueToken: false },
      });

      const result = await controller.token(mockReq, {
        grant_type: 'authorization_code',
        code: 'auth-code-123',
      });

      expect(result.opaque_token).toBeUndefined();
      expect(tokenService.generateOpaqueToken).not.toHaveBeenCalled();
    });

    it('should reject mismatched client ID (code bound to different app)', async () => {
      sessionService.consumeAuthorizationCode.mockResolvedValue({
        sessionId: 'session-abc',
        appId: 'other-app',
      });

      await expect(
        controller.token(mockReq, {
          grant_type: 'authorization_code',
          code: 'auth-code-123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should reject expired/invalid authorization code', async () => {
      sessionService.consumeAuthorizationCode.mockResolvedValue(null);

      await expect(
        controller.token(mockReq, {
          grant_type: 'authorization_code',
          code: 'expired-code',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should reject missing code parameter', async () => {
      await expect(
        controller.token(mockReq, {
          grant_type: 'authorization_code',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject when session not found', async () => {
      sessionService.getSession.mockResolvedValue(null);

      await expect(
        controller.token(mockReq, {
          grant_type: 'authorization_code',
          code: 'auth-code-123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('token (unsupported grant_type)', () => {
    it('should reject unsupported grant_type', async () => {
      await expect(
        controller.token(mockReq, {
          grant_type: 'client_credentials',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('token (client validation)', () => {
    it('should reject when client app is not found', async () => {
      appRegistryService.getApp.mockReturnValue(undefined);

      await expect(
        controller.token(mockReq, {
          grant_type: 'authorization_code',
          code: 'auth-code-123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should reject when client app is disabled', async () => {
      appRegistryService.getApp.mockReturnValue({
        ...mockAppConfig,
        enabled: false,
      });

      await expect(
        controller.token(mockReq, {
          grant_type: 'authorization_code',
          code: 'auth-code-123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});
