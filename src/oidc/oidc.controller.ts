import { randomBytes, randomUUID } from 'crypto';
import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Query,
  Redirect,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { AuditService } from '../audit/audit.service';
import { getClientIp } from '../common/utils/get-client-ip';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { SessionService } from '../session/session.service';
import { OidcService } from './oidc.service';

@ApiTags('OIDC')
@Controller('auth/oidc')
export class OidcController {
  private readonly logger = new Logger(OidcController.name);

  constructor(
    private readonly oidcService: OidcService,
    private readonly sessionService: SessionService,
    private readonly appRegistryService: AppRegistryService,
    private readonly auditService: AuditService,
  ) {}

  @Get('login')
  @UseGuards(RateLimitGuard)
  @ApiOperation({ summary: 'Initiate BC Services Card OIDC authentication' })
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
    if (!this.appRegistryService.isValidAuthMethod(appId, 'bcsc-oidc')) {
      throw new BadRequestException(
        `bcsc-oidc is not an allowed auth method for app '${appId}'`,
      );
    }

    const codeVerifier = randomBytes(32).toString('base64url');

    // Store auth state server-side; the opaque stateId becomes the OIDC state parameter
    // so the IdP callback carries no client-visible app/redirect payload.
    const stateId = await this.sessionService.storeAuthState(
      appId,
      redirectUri,
      codeVerifier,
    );

    const url = this.oidcService.generateAuthorizationUrl(
      stateId,
      codeVerifier,
    );

    return { url, statusCode: 302 };
  }

  @Get('callback')
  @ApiOperation({
    summary: 'BC Services Card OIDC callback — exchanges code for tokens',
  })
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!code || !state) {
      throw new BadRequestException('code and state are required');
    }

    // Consume server-side auth state atomically (single-use, prevents replay)
    const authState = await this.sessionService.consumeAuthState(state);
    if (!authState) {
      throw new BadRequestException('Unknown or expired state parameter');
    }

    const { appId, redirectUri, codeVerifier } = authState;

    if (!appId || !redirectUri || !codeVerifier) {
      throw new BadRequestException('Auth state is missing required fields');
    }

    const app = this.appRegistryService.getApp(appId);
    if (!app || !app.enabled) {
      throw new BadRequestException(`App '${appId}' not found or disabled`);
    }

    // Exchange authorization code for tokens at the Keycloak token endpoint
    const tokenEndpoint = this.oidcService.getTokenEndpoint();
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.oidcService.getCallbackUrl(),
      client_id: this.oidcService.getClientId(),
      client_secret: this.oidcService.getClientSecret(),
      code_verifier: codeVerifier,
    });

    let tokenResponse: globalThis.Response;
    try {
      tokenResponse = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
    } catch (err) {
      this.logger.error('Token exchange network error', err);
      throw new BadRequestException('Token exchange failed');
    }

    if (!tokenResponse.ok) {
      throw new BadRequestException('Token exchange failed');
    }

    const tokenData = (await tokenResponse.json()) as {
      access_token: string;
      id_token: string;
      refresh_token?: string;
    };

    // Validate ID token signature via Keycloak JWKS (jose)
    let claims;
    try {
      claims = await this.oidcService.validateIdToken(tokenData.id_token);
    } catch (err) {
      this.logger.warn('ID token validation failed', err);

      const correlationId =
        (req as Request & { correlationId?: string }).correlationId ?? null;

      await this.auditService.log({
        appId,
        identityGuid: null as unknown as string,
        authMethod: 'bcsc-oidc',
        action: 'oidc_callback',
        outcome: 'failure',
        ipAddress: getClientIp(req),
        userAgent: req.headers['user-agent'] ?? null,
        correlationId,
      });

      throw new BadRequestException('ID token validation failed');
    }

    const identity = this.oidcService.normalizeIdentity(claims);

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

    const correlationId =
      (req as Request & { correlationId?: string }).correlationId ?? null;

    await this.auditService.log({
      appId,
      identityGuid: identity.guid,
      authMethod: 'bcsc-oidc',
      action: 'oidc_callback',
      outcome: 'success',
      ipAddress: getClientIp(req),
      userAgent: req.headers['user-agent'] ?? null,
      correlationId,
    });

    // Redirect the downstream app to its registered callback with the one-time auth code
    const callbackUrl = new URL(redirectUri);
    callbackUrl.searchParams.set('code', authCode);

    res.redirect(callbackUrl.toString());
  }
}
