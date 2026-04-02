import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLog } from './entities/audit-log.entity';

export interface AuditLogEntry {
  appId: string;
  identityGuid: string | null;
  authMethod: string;
  action: string;
  outcome: string;
  failureReason?: string | null;
  ipAddress: string;
  userAgent?: string | null;
  correlationId?: string | null;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
  ) {}

  async log(entry: AuditLogEntry): Promise<void> {
    const log = new AuditLog();
    log.appId = entry.appId;
    log.identityGuid = entry.identityGuid;
    log.authMethod = entry.authMethod;
    log.action = entry.action;
    log.outcome = entry.outcome;
    log.failureReason = entry.failureReason ?? null;
    log.ipAddress = entry.ipAddress;
    log.userAgent = entry.userAgent ?? null;
    log.correlationId = entry.correlationId ?? null;
    await this.auditLogRepository.save(log);
  }
}
