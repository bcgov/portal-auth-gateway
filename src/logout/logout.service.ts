import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { SessionService } from '../session/session.service';

export interface LogoutResult {
  appId: string;
  authMethod: string;
}

@Injectable()
export class LogoutService {
  constructor(
    private readonly sessionService: SessionService,
    private readonly auditService: AuditService,
  ) {}

  async logout(
    opaqueToken: string,
    ipAddress: string,
    userAgent: string | null,
  ): Promise<LogoutResult | null> {
    const session =
      await this.sessionService.getSessionByOpaqueToken(opaqueToken);
    if (!session) {
      return null;
    }

    await this.sessionService.destroySession(session.sessionId);

    await this.auditService.log({
      appId: session.appId,
      identityGuid: session.identity.guid,
      authMethod: session.identity.authMethod,
      action: 'logout',
      outcome: 'success',
      ipAddress,
      userAgent,
    });

    return {
      appId: session.appId,
      authMethod: session.identity.authMethod,
    };
  }
}
