import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { SessionService } from './session.service';

@ApiTags('Session')
@Controller('auth')
export class SessionController {
  constructor(private readonly sessionService: SessionService) {}

  @Get('session')
  @ApiOperation({ summary: 'Get current session info' })
  async getSession(@Req() req: Request) {
    const token = (req.cookies as Record<string, string> | undefined)
      ?.auth_token;
    if (!token) throw new UnauthorizedException('No session token');

    const session = await this.sessionService.getSessionByOpaqueToken(token);
    if (!session) throw new UnauthorizedException('Invalid or expired session');

    return {
      session_id: session.sessionId,
      app_id: session.appId,
      identity: session.identity,
      expires_at: session.expiresAt,
    };
  }
}
