import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { SamlAssertionCache } from './entities/saml-assertion-cache.entity';

/**
 * Prevents replay attacks by tracking used SAML assertion IDs.
 *
 * Assertion IDs are stored until their expiry time. Any attempt to use a
 * previously-seen assertion ID is flagged as a replay.
 */
@Injectable()
export class ReplayPreventionService {
  constructor(
    @InjectRepository(SamlAssertionCache)
    private readonly cacheRepo: Repository<SamlAssertionCache>,
  ) {}

  /**
   * Returns true if the given assertionId has already been seen (replay detected).
   */
  async isReplay(assertionId: string): Promise<boolean> {
    const existing = await this.cacheRepo.findOne({ where: { assertionId } });
    return existing !== null;
  }

  /**
   * Records a new assertion ID with its expiry time.
   */
  async recordAssertion(assertionId: string, expiresAt: Date): Promise<void> {
    const entry = this.cacheRepo.create({ assertionId, expiresAt });
    await this.cacheRepo.save(entry);
  }

  /**
   * Removes all expired assertion cache entries.
   * Call periodically (e.g. via a cron job) to keep the table small.
   */
  async cleanExpired(): Promise<void> {
    await this.cacheRepo.delete({ expiresAt: LessThan(new Date()) });
  }
}
