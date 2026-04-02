export interface AppTokenConfig {
  jwtLifetimeSeconds: number;
  refreshTokenLifetimeSeconds: number;
  issueOpaqueToken: boolean;
}

export interface AppSidecarConfig {
  headerProfile: string;
  cacheIntrospectSeconds: number;
}

export interface AppRateLimitConfig {
  introspectPerMinute?: number;
}

export interface AppConfig {
  appId: string;
  name: string;
  description: string;
  integrationMode: 'sidecar' | 'jwt-direct';
  enabled: boolean;
  authMethods: string[];
  redirectUris: string[];
  logoutUris: string[];
  tokens: AppTokenConfig;
  rateLimits?: AppRateLimitConfig;
  sidecar?: AppSidecarConfig;
}
