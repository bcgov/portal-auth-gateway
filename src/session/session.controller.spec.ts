import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { SessionController } from './session.controller';
import { SessionService } from './session.service';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import { SessionData } from './interfaces/session-data.interface';
import type { Request } from 'express';

describe('SessionController', () => {
  let controller: SessionController;
  let sessionService: { getSessionByOpaqueToken: jest.Mock };

  const mockIdentity: NormalizedIdentity = {
    guid: 'test-guid-123',
    username: 'testuser',
    userType: 'Individual',
    displayName: 'Test User',
    email: 'test@example.com',
    authMethod: 'bceid-saml',
  };

  const mockSession: SessionData = {
    sessionId: 'session-abc',
    appId: 'myss',
    identity: mockIdentity,
    createdAt: 1000000,
    expiresAt: 1000900,
  };

  beforeEach(async () => {
    sessionService = {
      getSessionByOpaqueToken: jest.fn().mockResolvedValue(mockSession),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SessionController],
      providers: [{ provide: SessionService, useValue: sessionService }],
    }).compile();

    controller = module.get<SessionController>(SessionController);
  });

  describe('getSession', () => {
    it('should return session info from cookie', async () => {
      const mockReq = {
        cookies: { auth_token: 'valid-opaque-token' },
      } as unknown as Request;

      const result = await controller.getSession(mockReq);

      expect(result).toEqual({
        session_id: 'session-abc',
        app_id: 'myss',
        identity: mockIdentity,
        expires_at: 1000900,
      });
      expect(sessionService.getSessionByOpaqueToken).toHaveBeenCalledWith(
        'valid-opaque-token',
      );
    });

    it('should throw UnauthorizedException if no cookie', async () => {
      const mockReq = {
        cookies: {},
      } as unknown as Request;

      await expect(controller.getSession(mockReq)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException if cookies object is undefined', async () => {
      const mockReq = {
        cookies: undefined,
      } as unknown as Request;

      await expect(controller.getSession(mockReq)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException if session not found', async () => {
      sessionService.getSessionByOpaqueToken.mockResolvedValue(null);

      const mockReq = {
        cookies: { auth_token: 'invalid-token' },
      } as unknown as Request;

      await expect(controller.getSession(mockReq)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });
});
