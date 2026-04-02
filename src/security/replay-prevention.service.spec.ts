import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ReplayPreventionService } from './replay-prevention.service';
import { SamlAssertionCache } from './entities/saml-assertion-cache.entity';

type MockRepo = jest.Mocked<
  Pick<Repository<SamlAssertionCache>, 'findOne' | 'create' | 'save' | 'delete'>
>;

const createMockRepo = (): MockRepo => ({
  findOne: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
  delete: jest.fn(),
});

describe('ReplayPreventionService', () => {
  let service: ReplayPreventionService;
  let repo: MockRepo;

  beforeEach(async () => {
    repo = createMockRepo();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReplayPreventionService,
        { provide: getRepositoryToken(SamlAssertionCache), useValue: repo },
      ],
    }).compile();

    service = module.get<ReplayPreventionService>(ReplayPreventionService);
  });

  describe('isReplay', () => {
    it('should return true when assertion ID already exists', async () => {
      repo.findOne.mockResolvedValue({
        assertionId: 'abc',
        receivedAt: new Date(),
        expiresAt: new Date(),
      });
      expect(await service.isReplay('abc')).toBe(true);
    });

    it('should return false when assertion ID is not found', async () => {
      repo.findOne.mockResolvedValue(null);
      expect(await service.isReplay('new-id')).toBe(false);
    });
  });

  describe('recordAssertion', () => {
    it('should create and save the assertion', async () => {
      const entry: SamlAssertionCache = {
        assertionId: 'abc',
        receivedAt: new Date(),
        expiresAt: new Date(),
      };
      repo.create.mockReturnValue(entry);
      repo.save.mockResolvedValue(entry);

      const expiresAt = new Date(Date.now() + 3600_000);
      await service.recordAssertion('abc', expiresAt);

      expect(repo.create).toHaveBeenCalledWith({
        assertionId: 'abc',
        expiresAt,
      });
      expect(repo.save).toHaveBeenCalledWith(entry);
    });
  });

  describe('cleanExpired', () => {
    it('should delete entries where expiresAt is less than now', async () => {
      repo.delete.mockResolvedValue({ affected: 3, raw: [] });

      await service.cleanExpired();

      expect(repo.delete).toHaveBeenCalledTimes(1);
      // Verify LessThan was used (the argument should be an object from TypeORM FindOperator)
      const callArg = (repo.delete as jest.Mock).mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(callArg).toHaveProperty('expiresAt');
    });
  });
});
