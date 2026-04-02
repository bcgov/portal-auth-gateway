import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { IntrospectController } from './introspect.controller';
import { SessionService } from '../session/session.service';
import { ClientAuthGuard } from '../security/client-auth.guard';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import { SessionData } from '../session/interfaces/session-data.interface';
import type { Request } from 'express';

describe('IntrospectController', () => {
  let controller: IntrospectController;
  let sessionService: { getSessionByOpaqueToken: jest.Mock };

  const mockIdentity: NormalizedIdentity = {
    guid: 'test-guid-123',
    username: 'testuser',
    userType: 'Individual',
    displayName: 'Test User',
    email: 'test@example.com',
    authMethod: 'bceid-saml',
    bceid: { type: 'Basic', businessGuid: null },
  };

  const mockSession: SessionData = {
    sessionId: 'session-abc',
    appId: 'myss',
    identity: mockIdentity,
    createdAt: 1000000,
    expiresAt: Math.floor(Date.now() / 1000) + 900, // 15 min from now
  };

  const mockReq = { clientId: 'myss' } as Request & { clientId: string };

  beforeEach(async () => {
    sessionService = {
      getSessionByOpaqueToken: jest.fn().mockResolvedValue(mockSession),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [IntrospectController],
      providers: [
        { provide: SessionService, useValue: sessionService },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => {
              if (key === 'jwt.issuer') return 'https://auth-gateway.gov.bc.ca';
              return undefined;
            },
          },
        },
      ],
    })
      .overrideGuard(ClientAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<IntrospectController>(IntrospectController);
  });

  describe('introspect', () => {
    it('should return active=true with session data for valid token', async () => {
      const result = await controller.introspect(mockReq, {
        token: 'valid-opaque-token',
      });

      expect(result).toMatchObject({
        active: true,
        sub: 'test-guid-123',
        client_id: 'myss',
        token_type: 'Bearer',
        exp: mockSession.expiresAt,
        iat: mockSession.createdAt,
        iss: 'https://auth-gateway.gov.bc.ca',
        aud: 'myss',
        auth_method: 'bceid-saml',
        session_id: 'session-abc',
        app_id: 'myss',
      });

      expect(result['identity']).toEqual({
        guid: 'test-guid-123',
        username: 'testuser',
        user_type: 'Individual',
        display_name: 'Test User',
        email: 'test@example.com',
      });

      expect(result['bceid']).toEqual({ type: 'Basic', businessGuid: null });
    });

    it('should include bcsc claim when present', async () => {
      const bcscIdentity: NormalizedIdentity = {
        ...mockIdentity,
        authMethod: 'bcsc-oidc',
        bceid: undefined,
        bcsc: { sub: 'bcsc-sub-123' },
      };
      const bcscSession: SessionData = {
        ...mockSession,
        identity: bcscIdentity,
      };
      sessionService.getSessionByOpaqueToken.mockResolvedValue(bcscSession);

      const result = await controller.introspect(mockReq, {
        token: 'valid-bcsc-token',
      });

      expect(result['active']).toBe(true);
      expect(result['bcsc']).toEqual({ sub: 'bcsc-sub-123' });
      expect(result['bceid']).toBeUndefined();
    });

    it('should return active=false for unknown token', async () => {
      sessionService.getSessionByOpaqueToken.mockResolvedValue(null);

      const result = await controller.introspect(mockReq, {
        token: 'unknown-token',
      });

      expect(result).toEqual({ active: false });
    });

    it('should return active=false for expired session', async () => {
      const expiredSession: SessionData = {
        ...mockSession,
        expiresAt: Math.floor(Date.now() / 1000) - 100, // expired 100 seconds ago
      };
      sessionService.getSessionByOpaqueToken.mockResolvedValue(expiredSession);

      const result = await controller.introspect(mockReq, {
        token: 'expired-token',
      });

      expect(result).toEqual({ active: false });
    });
  });
});
