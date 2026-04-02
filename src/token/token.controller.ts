import {
  Controller,
  Post,
  Body,
  Req,
  BadRequestException,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags, ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import { ClientAuthGuard } from '../security/client-auth.guard';
import { SessionService } from '../session/session.service';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { TokenService } from './token.service';
import { TokenRequestDto } from './dto/token-request.dto';
import { TokenResponseDto } from './dto/token-response.dto';

@ApiTags('Token')
@Controller('auth')
@UseGuards(ClientAuthGuard)
export class TokenController {
  constructor(
    private readonly tokenService: TokenService,
    private readonly sessionService: SessionService,
    private readonly appRegistryService: AppRegistryService,
  ) {}

  @Post('token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Issue a JWT (and optionally an opaque token) for a client',
  })
  @ApiHeader({
    name: 'Authorization',
    description: 'Basic <base64(client_id:client_secret)>',
  })
  async token(
    @Req() req: Request & { clientId: string },
    @Body() body: TokenRequestDto,
  ): Promise<TokenResponseDto> {
    const clientId = req.clientId;

    const appConfig = this.appRegistryService.getApp(clientId);
    if (!appConfig || !appConfig.enabled) {
      throw new UnauthorizedException(
        'Client application not found or disabled',
      );
    }

    if (body.grant_type === 'authorization_code') {
      return this.handleAuthorizationCode(body, clientId, appConfig);
    }

    throw new BadRequestException(`Unsupported grant_type: ${body.grant_type}`);
  }

  private async handleAuthorizationCode(
    body: TokenRequestDto,
    clientId: string,
    appConfig: {
      tokens: { jwtLifetimeSeconds: number; issueOpaqueToken: boolean };
    },
  ): Promise<TokenResponseDto> {
    if (!body.code) {
      throw new BadRequestException('Missing required parameter: code');
    }

    // Consume the authorization code atomically (single-use, prevents replay)
    const codeData = await this.sessionService.consumeAuthorizationCode(
      body.code,
    );
    if (!codeData) {
      throw new UnauthorizedException('Invalid or expired authorization code');
    }

    // Verify the auth code was issued for this client
    if (codeData.appId !== clientId) {
      throw new UnauthorizedException(
        'Authorization code was issued to a different client',
      );
    }

    // Retrieve the session
    const session = await this.sessionService.getSession(codeData.sessionId);
    if (!session) {
      throw new UnauthorizedException('Session not found or expired');
    }

    const lifetimeSeconds = appConfig.tokens.jwtLifetimeSeconds;

    // Sign the JWT
    const accessToken = await this.tokenService.signJwt(
      session.identity,
      codeData.sessionId,
      clientId,
      lifetimeSeconds,
    );

    const response: TokenResponseDto = {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: lifetimeSeconds,
    };

    // Optionally issue an opaque token for sidecar introspection
    if (appConfig.tokens.issueOpaqueToken) {
      const opaqueToken = await this.tokenService.generateOpaqueToken(
        codeData.sessionId,
        lifetimeSeconds,
      );
      response.opaque_token = opaqueToken;
    }

    return response;
  }
}
