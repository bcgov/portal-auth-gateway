import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.constants';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

@Injectable()
export class RateLimitService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly configService: ConfigService,
  ) {}

  async checkLimit(
    key: string,
    maxPerMinute: number,
  ): Promise<RateLimitResult> {
    const bucketKey = `ratelimit:${key}:${Math.floor(Date.now() / 60000)}`;

    const results = await this.redis
      .multi()
      .incr(bucketKey)
      .pexpire(bucketKey, 60000)
      .exec();

    // results is an array of [error, value] pairs
    const count = (results?.[0]?.[1] as number) ?? 1;
    const allowed = count <= maxPerMinute;

    return {
      allowed,
      remaining: Math.max(0, maxPerMinute - count),
      retryAfterSeconds: allowed ? 0 : 60,
    };
  }

  getAuthPerIpLimit(): number {
    return this.configService.get<number>('rateLimit.authPerIpPerMinute') ?? 60;
  }

  getIntrospectPerAppLimit(): number {
    return (
      this.configService.get<number>('rateLimit.introspectPerAppPerMinute') ??
      1000
    );
  }

  getGlobalLimit(): number {
    return this.configService.get<number>('rateLimit.globalPerMinute') ?? 5000;
  }
}
