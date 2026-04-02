import { randomUUID } from 'crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  Redirect,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { AuditService } from '../audit/audit.service';
import { getClientIp } from '../common/utils/get-client-ip';
import { SessionService } from '../session/session.service';
import { SamlService } from './saml.service';

@ApiTags('SAML')
@Controller('auth/saml')
export class SamlController {
  constructor(
    private readonly samlService: SamlService,
    private readonly sessionService: SessionService,
    private readonly appRegistryService: AppRegistryService,
    private readonly auditService: AuditService,
  ) {}

  @Get('login')
  @UseGuards(RateLimitGuard)
  @ApiOperation({ summary: 'Initiate BCeID SAML authentication' })
  @Redirect()
  async login(
    @Query('app_id') appId: string,
    @Query('redirect_uri') redirectUri: string,
  ): Promise<{ url: string; statusCode: number }> {
    if (!appId || !redirectUri) {
      throw new BadRequestException('app_id and redirect_uri are required');
    }

    const app = this.appRegistryService.getApp(appId);
    if (!app) {
      throw new NotFoundException(`App '${appId}' not found`);
    }
    if (!app.enabled) {
      throw new BadRequestException(`App '${appId}' is disabled`);
    }
    if (!this.appRegistryService.isValidRedirectUri(appId, redirectUri)) {
      throw new BadRequestException(
        `redirect_uri is not registered for app '${appId}'`,
      );
    }
    if (!this.appRegistryService.isValidAuthMethod(appId, 'bceid-saml')) {
      throw new BadRequestException(
        `bceid-saml is not an allowed auth method for app '${appId}'`,
      );
    }

    const stateId = await this.sessionService.storeAuthState(
      appId,
      redirectUri,
    );
    const loginUrl = this.samlService.getLoginUrl(stateId);
    return { url: loginUrl, statusCode: 302 };
  }

  @Post('callback')
  @ApiOperation({ summary: 'BCeID SAML assertion callback' })
  async callback(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Read RelayState — this is the opaque stateId
    const relayState = body['RelayState'] as string | undefined;
    if (!relayState) {
      throw new BadRequestException('Missing RelayState in callback');
    }

    // Consume the auth state (atomic: prevents replay)
    const authState = await this.sessionService.consumeAuthState(relayState);
    if (!authState) {
      throw new BadRequestException('Invalid or expired auth state');
    }

    const { appId, redirectUri } = authState;

    const app = this.appRegistryService.getApp(appId);
    if (!app || !app.enabled) {
      throw new BadRequestException(`App '${appId}' not found or disabled`);
    }

    // Read SAMLResponse from body
    const samlResponse = body['SAMLResponse'] as string | undefined;
    if (!samlResponse) {
      throw new BadRequestException('Missing SAMLResponse in callback');
    }

    // Validate the SAML assertion via passport-saml (signature + conditions)
    let samlIdentity;
    try {
      samlIdentity = await this.samlService.validateAssertion(samlResponse);
    } catch (error) {
      const ipAddress = getClientIp(req);
      await this.auditService.log({
        appId,
        identityGuid: null,
        authMethod: 'bceid-saml',
        action: 'saml_callback',
        outcome: 'failure',
        failureReason:
          error instanceof Error ? error.message : 'SAML validation failed',
        ipAddress,
        userAgent: req.headers['user-agent'] ?? null,
        correlationId:
          (req as Request & { correlationId?: string }).correlationId ?? null,
      });
      throw new BadRequestException('SAML assertion validation failed');
    }

    const identity = this.samlService.normalizeIdentity(samlIdentity);

    const session = await this.sessionService.createSession(
      appId,
      identity,
      app.tokens.jwtLifetimeSeconds,
    );

    const authCode = randomUUID();
    await this.sessionService.storeAuthorizationCode(
      authCode,
      session.sessionId,
      appId,
    );

    const ipAddress = getClientIp(req);

    await this.auditService.log({
      appId,
      identityGuid: identity.guid,
      authMethod: 'bceid-saml',
      action: 'saml_callback',
      outcome: 'success',
      ipAddress,
      userAgent: req.headers['user-agent'] ?? null,
      correlationId:
        (req as Request & { correlationId?: string }).correlationId ?? null,
    });

    // Redirect app to its registered callback with the one-time auth code
    const callbackUrl = new URL(redirectUri);
    callbackUrl.searchParams.set('code', authCode);
    res.redirect(callbackUrl.toString());
  }
}
