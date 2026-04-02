import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { RateLimitService } from './rate-limit.service';
import { REDIS_CLIENT } from '../redis/redis.constants';

const mockExec = jest.fn();
const mockMulti = jest.fn().mockReturnValue({
  incr: jest.fn().mockReturnThis(),
  pexpire: jest.fn().mockReturnThis(),
  exec: mockExec,
});

const mockRedis = {
  multi: mockMulti,
};

describe('RateLimitService', () => {
  let service: RateLimitService;

  beforeEach(async () => {
    const mockConfigService = {
      get: jest.fn((key: string) => {
        const config: Record<string, unknown> = {
          'rateLimit.authPerIpPerMinute': 60,
          'rateLimit.introspectPerAppPerMinute': 1000,
          'rateLimit.globalPerMinute': 5000,
        };
        return config[key];
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RateLimitService,
        {
          provide: REDIS_CLIENT,
          useValue: mockRedis,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<RateLimitService>(RateLimitService);

    jest.clearAllMocks();
    // Re-attach multi mock after clearAllMocks
    mockMulti.mockReturnValue({
      incr: jest.fn().mockReturnThis(),
      pexpire: jest.fn().mockReturnThis(),
      exec: mockExec,
    });
    mockRedis.multi = mockMulti;
  });

  it('should allow requests under the limit', async () => {
    mockExec.mockResolvedValue([
      [null, 1],
      [null, 1],
    ]);

    const result = await service.checkLimit('auth:ip:1.2.3.4', 60);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(59);
    expect(result.retryAfterSeconds).toBe(0);
  });

  it('should reject requests over the limit', async () => {
    mockExec.mockResolvedValue([
      [null, 61],
      [null, 0],
    ]);

    const result = await service.checkLimit('auth:ip:1.2.3.4', 60);

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBe(60);
  });
});
