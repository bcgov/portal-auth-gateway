import { Test, TestingModule } from '@nestjs/testing';
import { SessionService } from './session.service';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import { REDIS_CLIENT } from '../redis/redis.constants';

const mockRedis = {
  set: jest.fn(),
  get: jest.fn(),
  del: jest.fn(),
  getdel: jest.fn(),
};

const testIdentity: NormalizedIdentity = {
  guid: 'ABC123',
  username: 'jsmith',
  userType: 'Individual',
  displayName: 'John Smith',
  email: 'j@example.com',
  authMethod: 'bceid-saml',
  bceid: { type: 'Basic', businessGuid: null },
};

describe('SessionService', () => {
  let service: SessionService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionService,
        {
          provide: REDIS_CLIENT,
          useValue: mockRedis,
        },
      ],
    }).compile();

    service = module.get<SessionService>(SessionService);

    jest.clearAllMocks();
  });

  it('should create a session and return session data', async () => {
    mockRedis.set.mockResolvedValue('OK');

    const ttlSeconds = 900;
    const result = await service.createSession(
      'myss-portal',
      testIdentity,
      ttlSeconds,
    );

    expect(result.sessionId).toBeDefined();
    expect(result.appId).toBe('myss-portal');
    expect(result.identity).toEqual(testIdentity);
    expect(result.createdAt).toBeDefined();
    expect(result.expiresAt).toBe(result.createdAt + ttlSeconds);

    expect(mockRedis.set).toHaveBeenCalledTimes(1);
    const [key, value, exFlag, exValue] = mockRedis.set.mock.calls[0] as [
      string,
      string,
      string,
      number,
    ];
    expect(key).toBe(`session:${result.sessionId}`);
    expect(JSON.parse(value)).toMatchObject({
      sessionId: result.sessionId,
      appId: 'myss-portal',
      identity: testIdentity,
    });
    expect(exFlag).toBe('EX');
    expect(exValue).toBe(ttlSeconds);
  });

  it('should retrieve an existing session', async () => {
    const storedSession = {
      sessionId: 'test-session-id',
      appId: 'myss-portal',
      identity: testIdentity,
      createdAt: 1700000000,
      expiresAt: 1700000900,
    };
    mockRedis.get.mockResolvedValue(JSON.stringify(storedSession));

    const result = await service.getSession('test-session-id');

    expect(result).toEqual(storedSession);
    expect(mockRedis.get).toHaveBeenCalledWith('session:test-session-id');
  });

  it('should return null for nonexistent session', async () => {
    mockRedis.get.mockResolvedValue(null);

    const result = await service.getSession('nonexistent-id');

    expect(result).toBeNull();
    expect(mockRedis.get).toHaveBeenCalledWith('session:nonexistent-id');
  });

  describe('destroySession', () => {
    it('should delete the session key', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRedis.del.mockResolvedValue(1);

      await service.destroySession('test-session-id');

      expect(mockRedis.del).toHaveBeenCalledWith('session:test-session-id');
    });

    it('should also delete the opaque token key when one is present', async () => {
      const sessionWithOpaque = {
        sessionId: 'test-session-id',
        appId: 'myss-portal',
        identity: testIdentity,
        opaqueToken: 'my-opaque-token',
        createdAt: 1700000000,
        expiresAt: 1700000900,
      };
      mockRedis.get.mockResolvedValue(JSON.stringify(sessionWithOpaque));
      mockRedis.del.mockResolvedValue(1);

      await service.destroySession('test-session-id');

      expect(mockRedis.del).toHaveBeenCalledWith('opaque:my-opaque-token');
      expect(mockRedis.del).toHaveBeenCalledWith('session:test-session-id');
    });

    it('should not attempt to delete opaque key when session has no opaque token', async () => {
      const sessionNoOpaque = {
        sessionId: 'test-session-id',
        appId: 'myss-portal',
        identity: testIdentity,
        createdAt: 1700000000,
        expiresAt: 1700000900,
      };
      mockRedis.get.mockResolvedValue(JSON.stringify(sessionNoOpaque));
      mockRedis.del.mockResolvedValue(1);

      await service.destroySession('test-session-id');

      expect(mockRedis.del).toHaveBeenCalledTimes(1);
      expect(mockRedis.del).toHaveBeenCalledWith('session:test-session-id');
    });
  });

  describe('storeOpaqueToken', () => {
    it('should update the session and store a denormalized opaque key', async () => {
      const session = {
        sessionId: 'test-session-id',
        appId: 'myss-portal',
        identity: testIdentity,
        createdAt: 1700000000,
        expiresAt: 1700000900,
      };
      mockRedis.get.mockResolvedValue(JSON.stringify(session));
      mockRedis.set.mockResolvedValue('OK');

      await service.storeOpaqueToken('opaque-abc', 'test-session-id', 900);

      expect(mockRedis.set).toHaveBeenCalledTimes(2);

      const [sessionKey, sessionVal, , sessionTtl] = mockRedis.set.mock
        .calls[0] as [string, string, string, number];
      expect(sessionKey).toBe('session:test-session-id');
      expect(JSON.parse(sessionVal)).toMatchObject({
        opaqueToken: 'opaque-abc',
      });
      expect(sessionTtl).toBe(900);

      const [opaqueKey, opaqueVal, , opaqueTtl] = mockRedis.set.mock
        .calls[1] as [string, string, string, number];
      expect(opaqueKey).toBe('opaque:opaque-abc');
      expect(JSON.parse(opaqueVal)).toMatchObject({
        opaqueToken: 'opaque-abc',
        sessionId: 'test-session-id',
      });
      expect(opaqueTtl).toBe(900);
    });

    it('should do nothing if the session does not exist', async () => {
      mockRedis.get.mockResolvedValue(null);

      await service.storeOpaqueToken('opaque-abc', 'nonexistent', 900);

      expect(mockRedis.set).not.toHaveBeenCalled();
    });
  });

  describe('getSessionByOpaqueToken', () => {
    it('should return session data directly from the opaque key (single-hop)', async () => {
      const sessionData = {
        sessionId: 'test-session-id',
        appId: 'myss-portal',
        identity: testIdentity,
        opaqueToken: 'opaque-abc',
        createdAt: 1700000000,
        expiresAt: 1700000900,
      };
      mockRedis.get.mockResolvedValue(JSON.stringify(sessionData));

      const result = await service.getSessionByOpaqueToken('opaque-abc');

      expect(result).toEqual(sessionData);
      expect(mockRedis.get).toHaveBeenCalledWith('opaque:opaque-abc');
      expect(mockRedis.get).toHaveBeenCalledTimes(1);
    });

    it('should return null for an unknown opaque token', async () => {
      mockRedis.get.mockResolvedValue(null);

      const result = await service.getSessionByOpaqueToken('unknown-token');

      expect(result).toBeNull();
    });
  });

  describe('storeAuthorizationCode', () => {
    it('should store code with sessionId and appId as JSON with 60s TTL', async () => {
      mockRedis.set.mockResolvedValue('OK');

      await service.storeAuthorizationCode(
        'code-xyz',
        'session-123',
        'myss-portal',
      );

      expect(mockRedis.set).toHaveBeenCalledWith(
        'authcode:code-xyz',
        JSON.stringify({ sessionId: 'session-123', appId: 'myss-portal' }),
        'EX',
        60,
      );
    });
  });

  describe('consumeAuthorizationCode', () => {
    it('should return { sessionId, appId } and atomically delete the key', async () => {
      mockRedis.getdel.mockResolvedValue(
        JSON.stringify({ sessionId: 'session-123', appId: 'myss-portal' }),
      );

      const result = await service.consumeAuthorizationCode('code-xyz');

      expect(result).toEqual({
        sessionId: 'session-123',
        appId: 'myss-portal',
      });
      expect(mockRedis.getdel).toHaveBeenCalledWith('authcode:code-xyz');
      expect(mockRedis.del).not.toHaveBeenCalled();
    });

    it('should return null for an unknown or expired code', async () => {
      mockRedis.getdel.mockResolvedValue(null);

      const result = await service.consumeAuthorizationCode('unknown-code');

      expect(result).toBeNull();
    });
  });

  describe('storeAuthState', () => {
    it('should store auth state and return a stateId', async () => {
      mockRedis.set.mockResolvedValue('OK');

      const stateId = await service.storeAuthState(
        'myss-portal',
        'https://app.example.com/callback',
        'pkce-verifier-abc',
      );

      expect(stateId).toBeDefined();
      expect(typeof stateId).toBe('string');

      expect(mockRedis.set).toHaveBeenCalledWith(
        `authstate:${stateId}`,
        JSON.stringify({
          appId: 'myss-portal',
          redirectUri: 'https://app.example.com/callback',
          codeVerifier: 'pkce-verifier-abc',
        }),
        'EX',
        300,
      );
    });

    it('should store auth state without codeVerifier', async () => {
      mockRedis.set.mockResolvedValue('OK');

      const stateId = await service.storeAuthState(
        'myss-portal',
        'https://app.example.com/callback',
      );

      expect(stateId).toBeDefined();
      expect(mockRedis.set).toHaveBeenCalledWith(
        `authstate:${stateId}`,
        JSON.stringify({
          appId: 'myss-portal',
          redirectUri: 'https://app.example.com/callback',
          codeVerifier: undefined,
        }),
        'EX',
        300,
      );
    });
  });

  describe('consumeAuthState', () => {
    it('should return AuthStateData and atomically delete the key', async () => {
      const stateData = {
        appId: 'myss-portal',
        redirectUri: 'https://app.example.com/callback',
        codeVerifier: 'pkce-verifier-abc',
      };
      mockRedis.getdel.mockResolvedValue(JSON.stringify(stateData));

      const result = await service.consumeAuthState('state-uuid-123');

      expect(result).toEqual(stateData);
      expect(mockRedis.getdel).toHaveBeenCalledWith('authstate:state-uuid-123');
      expect(mockRedis.del).not.toHaveBeenCalled();
    });

    it('should return null for an unknown or expired stateId', async () => {
      mockRedis.getdel.mockResolvedValue(null);

      const result = await service.consumeAuthState('unknown-state');

      expect(result).toBeNull();
    });
  });
});
