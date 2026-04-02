import {
  Controller,
  Post,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags, ApiHeader } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { ClientAuthGuard } from '../security/client-auth.guard';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { SessionService } from '../session/session.service';
import { IntrospectRequestDto } from './dto/introspect-request.dto';

@ApiTags('Token')
@Controller('auth')
export class IntrospectController {
  constructor(
    private readonly sessionService: SessionService,
    private readonly configService: ConfigService,
  ) {}

  @Post('introspect')
  @UseGuards(ClientAuthGuard, RateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Introspect an opaque token (RFC 7662)' })
  @ApiHeader({
    name: 'Authorization',
    description: 'Basic <base64(client_id:client_secret)>',
  })
  async introspect(
    @Req() req: Request & { clientId: string },
    @Body() body: IntrospectRequestDto,
  ): Promise<Record<string, unknown>> {
    const clientId = req.clientId;

    // Look up session by opaque token
    const session = await this.sessionService.getSessionByOpaqueToken(
      body.token,
    );
    if (!session) {
      return { active: false };
    }

    const now = Math.floor(Date.now() / 1000);

    if (session.expiresAt <= now) {
      return { active: false };
    }

    const { identity } = session;

    const response: Record<string, unknown> = {
      active: true,
      sub: identity.guid,
      client_id: clientId,
      token_type: 'Bearer',
      exp: session.expiresAt,
      iat: session.createdAt,
      iss: this.configService.get<string>('jwt.issuer'),
      aud: session.appId,
      auth_method: identity.authMethod,
      identity: {
        guid: identity.guid,
        username: identity.username,
        user_type: identity.userType,
        display_name: identity.displayName,
        email: identity.email,
      },
      session_id: session.sessionId,
      app_id: session.appId,
    };

    if (identity.bceid) {
      response['bceid'] = identity.bceid;
    }
    if (identity.bcsc) {
      response['bcsc'] = identity.bcsc;
    }

    return response;
  }
}
