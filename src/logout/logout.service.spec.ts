import { Test, TestingModule } from '@nestjs/testing';
import { LogoutService } from './logout.service';
import { SessionService } from '../session/session.service';
import { AuditService } from '../audit/audit.service';
import { SessionData } from '../session/interfaces/session-data.interface';

const mockSession: SessionData = {
  sessionId: 'sess-abc-123',
  appId: 'myss-portal',
  identity: {
    guid: 'user-guid-001',
    username: 'jsmith',
    userType: 'Individual',
    displayName: 'John Smith',
    email: 'jsmith@example.com',
    authMethod: 'bceid-saml',
    bceid: { type: 'Basic', businessGuid: null },
  },
  createdAt: 1700000000,
  expiresAt: 1700000900,
};

describe('LogoutService', () => {
  let service: LogoutService;
  let sessionService: jest.Mocked<SessionService>;
  let auditService: jest.Mocked<AuditService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LogoutService,
        {
          provide: SessionService,
          useValue: {
            getSessionByOpaqueToken: jest.fn(),
            destroySession: jest.fn(),
          },
        },
        {
          provide: AuditService,
          useValue: {
            log: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<LogoutService>(LogoutService);
    sessionService = module.get(SessionService);
    auditService = module.get(AuditService);
  });

  it('should destroy session and log the event', async () => {
    sessionService.getSessionByOpaqueToken.mockResolvedValue(mockSession);
    sessionService.destroySession.mockResolvedValue(undefined);
    auditService.log.mockResolvedValue(undefined);

    const result = await service.logout(
      'opaque-token-xyz',
      '10.0.0.1',
      'Mozilla/5.0',
    );

    expect(sessionService.destroySession).toHaveBeenCalledWith('sess-abc-123');
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 'myss-portal',
        action: 'logout',
        outcome: 'success',
      }),
    );
    expect(result).toEqual({ appId: 'myss-portal', authMethod: 'bceid-saml' });
  });

  it('should handle logout with no active session gracefully', async () => {
    sessionService.getSessionByOpaqueToken.mockResolvedValue(null);

    const result = await service.logout('nonexistent-token', '10.0.0.1', null);

    expect(sessionService.destroySession).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });
});
