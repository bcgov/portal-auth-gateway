import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.constants';

const MAX_ATTEMPTS = 5;
const WINDOW_SECONDS = 15 * 60; // 15 minutes

/**
 * Redis-backed service to throttle login attempts per identity key.
 *
 * An identity is throttled after 5 failed attempts within a 15-minute window.
 */
@Injectable()
export class ThrottleService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  private key(identityKey: string): string {
    return `throttle:${identityKey}`;
  }

  /**
   * Returns true if the identity key has reached the failure threshold.
   */
  async isThrottled(identityKey: string): Promise<boolean> {
    const count = await this.redis.get(this.key(identityKey));
    if (!count) return false;
    return parseInt(count, 10) >= MAX_ATTEMPTS;
  }

  /**
   * Records a login failure for the identity key.
   * Starts the 15-minute expiry window on the first failure.
   */
  async recordFailure(identityKey: string): Promise<void> {
    const k = this.key(identityKey);
    const count = await this.redis.incr(k);
    if (count === 1) {
      // First failure — start the expiry window
      await this.redis.expire(k, WINDOW_SECONDS);
    }
  }

  /**
   * Clears the throttle record for the identity key (e.g. on successful login).
   */
  async clearThrottle(identityKey: string): Promise<void> {
    await this.redis.del(this.key(identityKey));
  }
}
