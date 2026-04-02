import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  let controller: HealthController;
  let healthCheckService: jest.Mocked<HealthCheckService>;

  const mockHealthCheckService = {
    check: jest.fn(),
  };

  const mockTypeOrmHealthIndicator = {
    pingCheck: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthCheckService, useValue: mockHealthCheckService },
        {
          provide: TypeOrmHealthIndicator,
          useValue: mockTypeOrmHealthIndicator,
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    healthCheckService = module.get(HealthCheckService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('check() — liveness', () => {
    it('should return status ok from HealthCheckService', async () => {
      const result = { status: 'ok', info: {}, error: {}, details: {} };
      mockHealthCheckService.check.mockResolvedValue(result);

      const response = await controller.check();

      expect(healthCheckService.check).toHaveBeenCalledWith([]);
      expect(response).toEqual({
        status: 'ok',
        info: {},
        error: {},
        details: {},
      });
    });
  });

  describe('checkReady() — readiness', () => {
    it('should ping the database via TypeOrmHealthIndicator', async () => {
      const result = {
        status: 'ok',
        info: { database: { status: 'up' } },
        error: {},
        details: { database: { status: 'up' } },
      };
      mockHealthCheckService.check.mockResolvedValue(result);
      mockTypeOrmHealthIndicator.pingCheck.mockResolvedValue({
        database: { status: 'up' },
      });

      const response = await controller.checkReady();

      expect(healthCheckService.check).toHaveBeenCalledWith([
        expect.any(Function),
      ]);
      expect(response.status).toBe('ok');
    });
  });
});
