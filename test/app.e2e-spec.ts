/**
 * End-to-End Integration Tests — BC Gov Authentication Gateway
 *
 * These tests spin up a NestJS testing application with all TypeORM (PostgreSQL)
 * and Redis-dependent services mocked, so the suite runs without live
 * infrastructure.  Five test groups are covered:
 *   1. Health liveness
 *   2. Discovery (JWKS + OpenID configuration)
 *   3. SAML login parameter validation
 *   4. Token introspection authentication
 *   5. Prometheus metrics
 */

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  TerminusModule,
  HealthCheckService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const request = require('supertest') as (
  app: unknown,
) => import('supertest').SuperTest<import('supertest').Test>;
import { Server } from 'http';

// ── Controllers under test ─────────────────────────────────────────────────
import { HealthController } from '../src/health/health.controller';
import { MetricsController } from '../src/metrics/metrics.controller';
import { JwksController } from '../src/token/jwks.controller';
import { DiscoveryController } from '../src/token/discovery.controller';
import { IntrospectController } from '../src/token/introspect.controller';
import { SamlController } from '../src/saml/saml.controller';

// ── Services ───────────────────────────────────────────────────────────────
import { MetricsService } from '../src/metrics/metrics.service';
import { TokenService } from '../src/token/token.service';
import { SessionService } from '../src/session/session.service';
import { AppRegistryService } from '../src/app-registry/app-registry.service';
import { AuditService } from '../src/audit/audit.service';
import { SamlService } from '../src/saml/saml.service';
import { ClientAuthGuard } from '../src/security/client-auth.guard';
import { RateLimitGuard } from '../src/rate-limit/rate-limit.guard';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';

import configuration from '../src/config/configuration';

// ── Mock implementations ───────────────────────────────────────────────────

const mockSessionService = {
  onModuleInit: jest.fn(),
  createSession: jest.fn().mockResolvedValue({
    sessionId: 'mock-session-id',
    appId: 'test-app',
    identity: {},
    createdAt: 0,
    expiresAt: 9999999999,
  }),
  getSession: jest.fn().mockResolvedValue(null),
  destroySession: jest.fn().mockResolvedValue(undefined),
  storeOpaqueToken: jest.fn().mockResolvedValue(undefined),
  getSessionByOpaqueToken: jest.fn().mockResolvedValue(null),
  storeAuthorizationCode: jest.fn().mockResolvedValue(undefined),
  consumeAuthorizationCode: jest.fn().mockResolvedValue(null),
  storePkceVerifier: jest.fn().mockResolvedValue(undefined),
  consumePkceVerifier: jest.fn().mockResolvedValue(null),
};

const mockAuditService = {
  log: jest.fn().mockResolvedValue(undefined),
};

const mockSamlService = {
  getSamlConfig: jest.fn().mockReturnValue({}),
  getLoginUrl: jest
    .fn()
    .mockImplementation((appId: string, redirectUri: string) => {
      const relayState = Buffer.from(
        JSON.stringify({ appId, redirectUri }),
      ).toString('base64');
      return `https://idp.example.com/sso?RelayState=${relayState}`;
    }),
  normalizeIdentity: jest.fn(),
  checkReplay: jest.fn().mockResolvedValue(false),
};

const mockAppRegistry = {
  onModuleInit: jest.fn().mockResolvedValue(undefined),
  loadConfig: jest.fn().mockResolvedValue(undefined),
  getApp: jest.fn().mockImplementation((appId: string) => {
    const apps: Record<string, object> = {
      'test-app': {
        appId: 'test-app',
        name: 'Test Application',
        enabled: true,
        authMethods: ['bceid-saml'],
        redirectUris: ['http://localhost:4200/callback'],
        logoutUris: ['http://localhost:4200/'],
        tokens: {
          jwtLifetimeSeconds: 3600,
          refreshTokenLifetimeSeconds: 86400,
          issueOpaqueToken: false,
        },
      },
      'myss-legacy': {
        appId: 'myss-legacy',
        name: 'MySelfServe',
        enabled: true,
        authMethods: ['bceid-saml', 'bcsc-oidc'],
        redirectUris: ['http://localhost:64649/Auth/Login/'],
        logoutUris: ['http://localhost:64649/Logoff.html'],
        tokens: {
          jwtLifetimeSeconds: 900,
          refreshTokenLifetimeSeconds: 28800,
          issueOpaqueToken: true,
        },
      },
    };
    return apps[appId];
  }),
  isValidRedirectUri: jest
    .fn()
    .mockImplementation((appId: string, uri: string) => {
      const uris: Record<string, string[]> = {
        'test-app': ['http://localhost:4200/callback'],
        'myss-legacy': ['http://localhost:64649/Auth/Login/'],
      };
      return (uris[appId] ?? []).includes(uri);
    }),
  isValidAuthMethod: jest
    .fn()
    .mockImplementation((appId: string, method: string) => {
      const methods: Record<string, string[]> = {
        'test-app': ['bceid-saml'],
        'myss-legacy': ['bceid-saml', 'bcsc-oidc'],
      };
      return (methods[appId] ?? []).includes(method);
    }),
  setClientSecretHash: jest.fn(),
  validateClientCredentials: jest.fn().mockResolvedValue(false),
};

const mockHealthCheckService = {
  check: jest
    .fn()
    .mockResolvedValue({ status: 'ok', info: {}, error: {}, details: {} }),
};

const mockTypeOrmHealthIndicator = {
  pingCheck: jest.fn().mockResolvedValue({ database: { status: 'up' } }),
};

const mockRateLimitService = {
  onModuleInit: jest.fn(),
  checkLimit: jest
    .fn()
    .mockResolvedValue({ allowed: true, remaining: 99, retryAfterSeconds: 0 }),
  getAuthPerIpLimit: jest.fn().mockReturnValue(60),
  getIntrospectPerAppLimit: jest.fn().mockReturnValue(1000),
  getGlobalLimit: jest.fn().mockReturnValue(5000),
};

// ── Test application setup ─────────────────────────────────────────────────

describe('Authentication Gateway (e2e)', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
          ignoreEnvFile: true,
        }),
        TerminusModule,
      ],
      controllers: [
        HealthController,
        MetricsController,
        JwksController,
        DiscoveryController,
        IntrospectController,
        SamlController,
      ],
      providers: [
        MetricsService,
        TokenService,
        ClientAuthGuard,
        RateLimitGuard,
        { provide: SessionService, useValue: mockSessionService },
        { provide: AppRegistryService, useValue: mockAppRegistry },
        { provide: AuditService, useValue: mockAuditService },
        { provide: SamlService, useValue: mockSamlService },
        { provide: HealthCheckService, useValue: mockHealthCheckService },
        {
          provide: TypeOrmHealthIndicator,
          useValue: mockTypeOrmHealthIndicator,
        },
        { provide: RateLimitService, useValue: mockRateLimitService },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    await app.init();
  }, 30000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  // ── 1. Health ──────────────────────────────────────────────────────────────

  describe('Health', () => {
    it('GET /health returns 200 with status ok', async () => {
      const res = await request(app.getHttpServer()).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok' });
    });
  });

  // ── 2. Discovery ───────────────────────────────────────────────────────────

  describe('Discovery', () => {
    it('GET /.well-known/jwks.json returns a keys array', async () => {
      const res = await request(app.getHttpServer()).get(
        '/.well-known/jwks.json',
      );
      const body = res.body as { keys: unknown[] };
      expect(res.status).toBe(200);
      expect(body).toHaveProperty('keys');
      expect(Array.isArray(body.keys)).toBe(true);
      expect(body.keys.length).toBeGreaterThan(0);
    });

    it('GET /.well-known/openid-configuration returns discovery document', async () => {
      const res = await request(app.getHttpServer()).get(
        '/.well-known/openid-configuration',
      );
      const body = res.body as {
        issuer: string;
        token_endpoint: string;
        jwks_uri: string;
      };
      expect(res.status).toBe(200);
      expect(body).toHaveProperty('issuer');
      expect(body).toHaveProperty('token_endpoint');
      expect(body).toHaveProperty('jwks_uri');
      expect(typeof body.issuer).toBe('string');
      expect(typeof body.token_endpoint).toBe('string');
      expect(typeof body.jwks_uri).toBe('string');
    });
  });

  // ── 3. SAML Login Validation ───────────────────────────────────────────────

  describe('SAML Login', () => {
    it('GET /auth/saml/login rejects request missing both params (400)', async () => {
      const res = await request(app.getHttpServer()).get('/auth/saml/login');
      expect(res.status).toBe(400);
    });

    it('GET /auth/saml/login rejects request missing redirect_uri (400)', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/saml/login')
        .query({ app_id: 'test-app' });
      expect(res.status).toBe(400);
    });

    it('GET /auth/saml/login rejects request missing app_id (400)', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/saml/login')
        .query({ redirect_uri: 'http://localhost:4200/callback' });
      expect(res.status).toBe(400);
    });

    it('GET /auth/saml/login rejects unknown app_id (404)', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/saml/login')
        .query({
          app_id: 'nonexistent-app',
          redirect_uri: 'http://localhost:4200/callback',
        });
      expect(res.status).toBe(404);
    });

    it('GET /auth/saml/login rejects unregistered redirect_uri (400)', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/saml/login')
        .query({ app_id: 'test-app', redirect_uri: 'http://evil.com/steal' });
      expect(res.status).toBe(400);
    });
  });

  // ── 4. Introspection Authentication ───────────────────────────────────────

  describe('Introspection', () => {
    it('POST /auth/introspect rejects unauthenticated requests (401)', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/introspect')
        .send({ token: 'some-opaque-token' });
      expect(res.status).toBe(401);
    });

    it('POST /auth/introspect rejects invalid Basic credentials (401)', async () => {
      const invalidCredentials = Buffer.from('bad-client:bad-secret').toString(
        'base64',
      );
      const res = await request(app.getHttpServer())
        .post('/auth/introspect')
        .set('Authorization', `Basic ${invalidCredentials}`)
        .send({ token: 'some-opaque-token' });
      expect(res.status).toBe(401);
    });
  });

  // ── 5. Metrics ─────────────────────────────────────────────────────────────

  describe('Metrics', () => {
    it('GET /metrics returns 200 with Prometheus format', async () => {
      const res = await request(app.getHttpServer()).get('/metrics');
      expect(res.status).toBe(200);
      // Prometheus text format — should contain at least one default Node.js metric
      const body = res.text;
      expect(body).toMatch(/nodejs_|process_/);
    });

    it('GET /metrics Content-Type includes text/plain', async () => {
      const res = await request(app.getHttpServer()).get('/metrics');
      expect(res.headers['content-type']).toMatch(/text\/plain/);
    });
  });
});
