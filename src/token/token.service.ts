import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jose from 'jose';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import { SessionService } from '../session/session.service';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';

export interface JwtPayload {
  iss: string;
  sub: string;
  aud: string;
  iat: number;
  exp: number;
  auth_method: string;
  identity: {
    guid: string;
    username: string;
    user_type: string;
    display_name: string;
    email: string | null;
  };
  session_id: string;
  app_id: string;
  bceid?: {
    type: string;
    businessGuid: string | null;
  };
  bcsc?: {
    sub: string;
  };
}

@Injectable()
export class TokenService implements OnModuleInit {
  private readonly logger = new Logger(TokenService.name);
  private privateKey!: CryptoKey;
  private publicJwk!: jose.JWK;
  private readonly kid = 'default';

  constructor(
    private readonly configService: ConfigService,
    private readonly sessionService: SessionService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.loadOrGenerateKey();
  }

  private async loadOrGenerateKey(): Promise<void> {
    // 1. Try JWK JSON from env var jwt.privateKey
    const privateKeyJwkJson = this.configService.get<string>('jwt.privateKey');
    if (privateKeyJwkJson) {
      try {
        const jwk = JSON.parse(privateKeyJwkJson) as jose.JWK;
        this.privateKey = (await jose.importJWK(jwk, 'RS256')) as CryptoKey;
        // Build public JWK by stripping private fields
        this.publicJwk = this.stripPrivateFields({ ...jwk });
        this.logger.log('Loaded RSA private key from jwt.privateKey (JWK)');
        return;
      } catch (err) {
        this.logger.warn(
          `Failed to parse jwt.privateKey as JWK: ${String(err)}`,
        );
      }
    }

    // 2. Try PEM file from jwt.privateKeyPath
    const privateKeyPath = this.configService.get<string>('jwt.privateKeyPath');
    if (privateKeyPath) {
      try {
        const pem = fs.readFileSync(privateKeyPath, 'utf8');
        this.privateKey = await jose.importPKCS8(pem, 'RS256');
        const publicKey = await jose.importSPKI(
          fs.readFileSync(privateKeyPath.replace('.key', '.crt'), 'utf8'),
          'RS256',
        );
        this.publicJwk = await jose.exportJWK(publicKey);
        this.publicJwk.use = 'sig';
        this.publicJwk.alg = 'RS256';
        this.publicJwk.kid = this.kid;
        this.logger.log(`Loaded RSA private key from file: ${privateKeyPath}`);
        return;
      } catch (err) {
        this.logger.warn(
          `Failed to load key from path ${privateKeyPath}: ${String(err)}`,
        );
      }
    }

    // 3. Generate ephemeral key (dev only)
    this.logger.warn(
      'No RSA key configured — generating ephemeral key pair (dev mode only)',
    );
    const { privateKey, publicKey } = await jose.generateKeyPair('RS256', {
      modulusLength: 2048,
      extractable: true,
    });
    this.privateKey = privateKey;
    this.publicJwk = await jose.exportJWK(publicKey);
    this.publicJwk.use = 'sig';
    this.publicJwk.alg = 'RS256';
    this.publicJwk.kid = this.kid;
  }

  private stripPrivateFields(jwk: jose.JWK): jose.JWK {
    const pub = { ...jwk };
    delete pub.d;
    delete pub.p;
    delete pub.q;
    delete pub.dp;
    delete pub.dq;
    delete pub.qi;
    pub.use = 'sig';
    pub.alg = 'RS256';
    pub.kid = this.kid;
    return pub;
  }

  /**
   * Sign a JWT with RS256.
   */
  async signJwt(
    identity: NormalizedIdentity,
    sessionId: string,
    appId: string,
    lifetimeSeconds: number,
  ): Promise<string> {
    const issuer =
      this.configService.get<string>('jwt.issuer') ??
      'https://auth-gateway.gov.bc.ca';
    const now = Math.floor(Date.now() / 1000);

    const payload: Record<string, unknown> = {
      auth_method: identity.authMethod,
      identity: {
        guid: identity.guid,
        username: identity.username,
        user_type: identity.userType,
        display_name: identity.displayName,
        email: identity.email,
      },
      session_id: sessionId,
      app_id: appId,
    };

    if (identity.bceid) {
      payload['bceid'] = identity.bceid;
    }
    if (identity.bcsc) {
      payload['bcsc'] = identity.bcsc;
    }

    const jwt = await new jose.SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', kid: this.kid })
      .setIssuer(issuer)
      .setSubject(identity.guid)
      .setAudience(appId)
      .setIssuedAt(now)
      .setExpirationTime(now + lifetimeSeconds)
      .sign(this.privateKey);

    return jwt;
  }

  /**
   * Generate a random opaque token and store it in the session service.
   */
  async generateOpaqueToken(
    sessionId: string,
    ttlSeconds: number,
  ): Promise<string> {
    const token = randomBytes(32).toString('hex');
    await this.sessionService.storeOpaqueToken(token, sessionId, ttlSeconds);
    return token;
  }

  /**
   * Return the public JWKS (no private key material).
   */
  getJwks(): { keys: jose.JWK[] } {
    return { keys: [this.publicJwk] };
  }

  /**
   * Return the OpenID Connect discovery document.
   */
  getDiscoveryDocument(): Record<string, unknown> {
    const issuer =
      this.configService.get<string>('jwt.issuer') ??
      'https://auth-gateway.gov.bc.ca';
    const baseUrl = this.configService.get<string>('baseUrl') ?? issuer;

    return {
      issuer,
      authorization_endpoint: `${baseUrl}/auth/saml/login`,
      end_session_endpoint: `${baseUrl}/auth/logout`,
      token_endpoint: `${baseUrl}/auth/token`,
      introspection_endpoint: `${baseUrl}/auth/introspect`,
      grant_types_supported: ['authorization_code'],
      jwks_uri: `${baseUrl}/.well-known/jwks.json`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic'],
      introspection_endpoint_auth_methods_supported: ['client_secret_basic'],
      scopes_supported: ['openid', 'profile', 'email'],
      claims_supported: [
        'sub',
        'iss',
        'aud',
        'iat',
        'exp',
        'auth_method',
        'identity',
        'session_id',
        'app_id',
      ],
    };
  }
}
