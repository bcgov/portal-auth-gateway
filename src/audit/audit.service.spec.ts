import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AuditService, AuditLogEntry } from './audit.service';
import { AuditLog } from './entities/audit-log.entity';

describe('AuditService', () => {
  let service: AuditService;
  const mockRepository = { save: jest.fn().mockResolvedValue({}) };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        {
          provide: getRepositoryToken(AuditLog),
          useValue: mockRepository,
        },
      ],
    }).compile();

    service = module.get<AuditService>(AuditService);
    jest.clearAllMocks();
  });

  it('should log an authentication event', async () => {
    const entry: AuditLogEntry = {
      appId: 'myss-portal',
      identityGuid: 'abc-123-guid',
      authMethod: 'bceid-saml',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      ipAddress: '192.168.1.1',
      userAgent: 'Mozilla/5.0',
      correlationId: 'corr-001',
    };

    await service.log(entry);

    expect(mockRepository.save).toHaveBeenCalledTimes(1);
    const saved = mockRepository.save.mock.calls[0][0] as AuditLog;
    expect(saved.appId).toBe('myss-portal');
    expect(saved.identityGuid).toBe('abc-123-guid');
    expect(saved.authMethod).toBe('bceid-saml');
    expect(saved.action).toBe('LOGIN');
    expect(saved.outcome).toBe('SUCCESS');
    expect(saved.failureReason).toBeNull();
    expect(saved.ipAddress).toBe('192.168.1.1');
    expect(saved.userAgent).toBe('Mozilla/5.0');
    expect(saved.correlationId).toBe('corr-001');
  });

  it('should log a failure event with reason', async () => {
    const entry: AuditLogEntry = {
      appId: 'myss-portal',
      identityGuid: null,
      authMethod: 'bceid-saml',
      action: 'LOGIN',
      outcome: 'FAILURE',
      failureReason: 'Invalid SAML assertion signature',
      ipAddress: '10.0.0.5',
    };

    await service.log(entry);

    expect(mockRepository.save).toHaveBeenCalledTimes(1);
    const saved = mockRepository.save.mock.calls[0][0] as AuditLog;
    expect(saved.identityGuid).toBeNull();
    expect(saved.outcome).toBe('FAILURE');
    expect(saved.failureReason).toBe('Invalid SAML assertion signature');
    expect(saved.userAgent).toBeNull();
    expect(saved.correlationId).toBeNull();
  });
});
