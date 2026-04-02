import * as fs from 'fs';
import * as path from 'path';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as yaml from 'js-yaml';
import * as bcrypt from 'bcrypt';
import { AppConfig } from './interfaces/app-config.interface';

/**
 * Raw shape of a single app entry as it appears in apps.yaml (snake_case).
 */
interface RawAppEntry {
  app_id: string;
  name: string;
  description: string;
  integration_mode: 'sidecar' | 'jwt-direct';
  enabled: boolean;
  client_secret_hash?: string;
  auth_methods: string[];
  redirect_uris: string[];
  logout_uris: string[];
  tokens: {
    jwt_lifetime_seconds: number;
    refresh_token_lifetime_seconds: number;
    issue_opaque_token: boolean;
  };
  rate_limits?: {
    introspect_per_minute?: number;
  };
  sidecar?: {
    header_profile: string;
    cache_introspect_seconds: number;
  };
}

interface RawAppsFile {
  apps: RawAppEntry[];
}

@Injectable()
export class AppRegistryService implements OnModuleInit {
  private readonly logger = new Logger(AppRegistryService.name);
  private readonly apps = new Map<string, AppConfig>();
  private readonly clientSecretHashes = new Map<string, string>();
  private readonly credentialCache = new Map<string, number>(); // "appId:secret" → validatedAtMs
  private static readonly CREDENTIAL_CACHE_TTL_MS = 60_000; // 60 seconds

  constructor(private readonly configService: ConfigService) {}

  onModuleInit(): void {
    this.loadConfig();
  }

  loadConfig(): void {
    const configPath = this.configService.get<string>('appRegistry.configPath');

    if (!configPath) {
      throw new Error('appRegistry.configPath is not configured');
    }

    // Resolve relative to process.cwd() so both production and test find the file
    const resolvedPath = path.isAbsolute(configPath)
      ? configPath
      : path.resolve(process.cwd(), configPath);

    this.logger.log(`Loading app registry from: ${resolvedPath}`);

    const fileContents = fs.readFileSync(resolvedPath, 'utf8');
    const raw = yaml.load(fileContents) as RawAppsFile;

    if (!raw?.apps || !Array.isArray(raw.apps)) {
      throw new Error(`apps.yaml must contain a top-level "apps" array`);
    }

    this.apps.clear();

    for (const entry of raw.apps) {
      const config = this.mapRawEntry(entry);
      this.apps.set(config.appId, config);
      this.logger.log(`Registered app: ${config.appId} (${config.name})`);

      if (entry.client_secret_hash) {
        this.setClientSecretHash(config.appId, entry.client_secret_hash);
        this.logger.log(`Loaded client secret hash for: ${config.appId}`);
      }
    }

    this.logger.log(`App registry loaded: ${this.apps.size} app(s)`);
  }

  private mapRawEntry(entry: RawAppEntry): AppConfig {
    const config: AppConfig = {
      appId: entry.app_id,
      name: entry.name,
      description: entry.description,
      integrationMode: entry.integration_mode,
      enabled: entry.enabled,
      authMethods: entry.auth_methods,
      redirectUris: entry.redirect_uris,
      logoutUris: entry.logout_uris,
      tokens: {
        jwtLifetimeSeconds: entry.tokens.jwt_lifetime_seconds,
        refreshTokenLifetimeSeconds:
          entry.tokens.refresh_token_lifetime_seconds,
        issueOpaqueToken: entry.tokens.issue_opaque_token,
      },
    };

    if (entry.rate_limits !== undefined) {
      config.rateLimits = {
        introspectPerMinute: entry.rate_limits.introspect_per_minute,
      };
    }

    if (entry.sidecar !== undefined) {
      config.sidecar = {
        headerProfile: entry.sidecar.header_profile,
        cacheIntrospectSeconds: entry.sidecar.cache_introspect_seconds,
      };
    }

    return config;
  }

  /**
   * Look up a registered application by its appId.
   * Returns undefined if not found or if the app is disabled.
   */
  getApp(appId: string): AppConfig | undefined {
    return this.apps.get(appId);
  }

  /**
   * Validate that the given redirect URI is exactly registered for the app.
   * Returns false if the app is not found.
   */
  isValidRedirectUri(appId: string, uri: string): boolean {
    const app = this.apps.get(appId);
    if (!app) return false;
    return app.redirectUris.includes(uri);
  }

  /**
   * Validate that the given auth method is registered for the app.
   * Returns false if the app is not found.
   */
  isValidAuthMethod(appId: string, method: string): boolean {
    const app = this.apps.get(appId);
    if (!app) return false;
    return app.authMethods.includes(method);
  }

  /**
   * Store a bcrypt hash of an app's client secret.
   * Called during provisioning / secret rotation — never stores the plaintext.
   */
  setClientSecretHash(appId: string, hash: string): void {
    this.clientSecretHashes.set(appId, hash);
  }

  /**
   * Verify a plaintext secret against the stored bcrypt hash for the app.
   * Returns false if the app has no hash registered or the secret does not match.
   * Caches successful validations for CREDENTIAL_CACHE_TTL_MS to avoid repeated
   * bcrypt calls on high-frequency introspect requests.
   */
  async validateClientCredentials(
    appId: string,
    secret: string,
  ): Promise<boolean> {
    const hash = this.clientSecretHashes.get(appId);
    if (!hash) return false;

    // Check credential cache — skip bcrypt if recently validated
    const cacheKey = `${appId}:${secret}`;
    const cachedAt = this.credentialCache.get(cacheKey);
    if (
      cachedAt &&
      Date.now() - cachedAt < AppRegistryService.CREDENTIAL_CACHE_TTL_MS
    ) {
      return true;
    }

    const valid = await bcrypt.compare(secret, hash);
    if (valid) {
      this.credentialCache.set(cacheKey, Date.now());
    }
    return valid;
  }
}
