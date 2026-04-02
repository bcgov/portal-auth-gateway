import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'crypto';
import { REDIS_CLIENT } from '../redis/redis.constants';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import { SessionData } from './interfaces/session-data.interface';

export interface AuthStateData {
  appId: string;
  redirectUri: string;
  codeVerifier?: string;
}

@Injectable()
export class SessionService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async createSession(
    appId: string,
    identity: NormalizedIdentity,
    ttlSeconds: number,
  ): Promise<SessionData> {
    const sessionId = randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const session: SessionData = {
      sessionId,
      appId,
      identity,
      createdAt: now,
      expiresAt: now + ttlSeconds,
    };
    await this.redis.set(
      `session:${sessionId}`,
      JSON.stringify(session),
      'EX',
      ttlSeconds,
    );
    return session;
  }

  async getSession(sessionId: string): Promise<SessionData | null> {
    const raw = await this.redis.get(`session:${sessionId}`);
    if (!raw) return null;
    return JSON.parse(raw) as SessionData;
  }

  async destroySession(sessionId: string): Promise<void> {
    const raw = await this.redis.get(`session:${sessionId}`);
    if (raw) {
      const session = JSON.parse(raw) as SessionData;
      if (session.opaqueToken) {
        await this.redis.del(`opaque:${session.opaqueToken}`);
      }
    }
    await this.redis.del(`session:${sessionId}`);
  }

  async storeOpaqueToken(
    token: string,
    sessionId: string,
    ttlSeconds: number,
  ): Promise<void> {
    const session = await this.getSession(sessionId);
    if (!session) return;
    session.opaqueToken = token;
    // Update session with opaque token ref (for cleanup on logout)
    await this.redis.set(
      `session:${sessionId}`,
      JSON.stringify(session),
      'EX',
      ttlSeconds,
    );
    // Denormalized: store full session data at opaque key (single-hop introspection)
    await this.redis.set(
      `opaque:${token}`,
      JSON.stringify(session),
      'EX',
      ttlSeconds,
    );
  }

  async getSessionByOpaqueToken(token: string): Promise<SessionData | null> {
    const raw = await this.redis.get(`opaque:${token}`);
    if (!raw) return null;
    return JSON.parse(raw) as SessionData;
  }

  async storeAuthorizationCode(
    code: string,
    sessionId: string,
    appId: string,
  ): Promise<void> {
    await this.redis.set(
      `authcode:${code}`,
      JSON.stringify({ sessionId, appId }),
      'EX',
      60,
    );
  }

  async consumeAuthorizationCode(
    code: string,
  ): Promise<{ sessionId: string; appId: string } | null> {
    const raw = await this.redis.getdel(`authcode:${code}`);
    if (!raw) return null;
    return JSON.parse(raw) as { sessionId: string; appId: string };
  }

  async storeAuthState(
    appId: string,
    redirectUri: string,
    codeVerifier?: string,
  ): Promise<string> {
    const stateId = randomUUID();
    const data: AuthStateData = { appId, redirectUri, codeVerifier };
    await this.redis.set(
      `authstate:${stateId}`,
      JSON.stringify(data),
      'EX',
      300,
    );
    return stateId;
  }

  async consumeAuthState(stateId: string): Promise<AuthStateData | null> {
    const raw = await this.redis.getdel(`authstate:${stateId}`);
    if (!raw) return null;
    return JSON.parse(raw) as AuthStateData;
  }
}
