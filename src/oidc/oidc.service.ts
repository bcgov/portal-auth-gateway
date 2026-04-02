import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jose from 'jose';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import { OidcClaims } from './interfaces/oidc-identity.interface';

@Injectable()
export class OidcService {
  private readonly logger = new Logger(OidcService.name);
  private jwksClient: ReturnType<typeof jose.createRemoteJWKSet> | null = null;

  constructor(private readonly configService: ConfigService) {}

  private getJwksClient(): ReturnType<typeof jose.createRemoteJWKSet> {
    if (!this.jwksClient) {
      const issuer = this.configService.get<string>('oidc.issuer') ?? '';
      const jwksUri = `${issuer}/protocol/openid-connect/certs`;
      this.logger.log(`Initializing JWKS client from ${jwksUri}`);
      this.jwksClient = jose.createRemoteJWKSet(new URL(jwksUri));
    }
    return this.jwksClient;
  }

  getTokenEndpoint(): string {
    const issuer = this.configService.get<string>('oidc.issuer') ?? '';
    return `${issuer}/protocol/openid-connect/token`;
  }

  getClientId(): string {
    return this.configService.get<string>('oidc.clientId') ?? '';
  }

  getClientSecret(): string {
    return this.configService.get<string>('oidc.clientSecret') ?? '';
  }

  getCallbackUrl(): string {
    return this.configService.get<string>('oidc.callbackUrl') ?? '';
  }

  generateAuthorizationUrl(stateId: string, codeVerifier: string): string {
    const issuer = this.configService.get<string>('oidc.issuer') ?? '';
    const clientId = this.configService.get<string>('oidc.clientId') ?? '';
    const callbackUrl = this.getCallbackUrl();
    const scope =
      this.configService.get<string>('oidc.scope') ?? 'openid profile email';

    // code_challenge = BASE64URL(SHA256(ASCII(code_verifier)))
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    const url = new URL(`${issuer}/protocol/openid-connect/auth`);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', callbackUrl);
    url.searchParams.set('scope', scope);
    url.searchParams.set('state', stateId);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');

    return url.toString();
  }

  async validateIdToken(idToken: string): Promise<OidcClaims> {
    const jwks = this.getJwksClient();
    const issuer = this.configService.get<string>('oidc.issuer') ?? '';
    const clientId = this.getClientId();

    const { payload } = await jose.jwtVerify(idToken, jwks, {
      issuer,
      audience: clientId,
    });

    return payload as unknown as OidcClaims;
  }

  normalizeIdentity(claims: OidcClaims): NormalizedIdentity {
    const displayName =
      claims.display_name ??
      (claims.given_name || claims.family_name
        ? `${claims.given_name ?? ''} ${claims.family_name ?? ''}`.trim()
        : claims.sub);

    const identity: NormalizedIdentity = {
      guid: claims.sub,
      username: claims.sub,
      userType: 'Individual',
      displayName,
      email: claims.email ?? null,
      authMethod: 'bcsc-oidc',
      bcsc: {
        sub: claims.sub,
      },
    };

    return identity;
  }
}
