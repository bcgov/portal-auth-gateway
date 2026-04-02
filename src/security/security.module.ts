import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SamlAssertionCache } from './entities/saml-assertion-cache.entity';
import { ClientAuthGuard } from './client-auth.guard';
import { ReplayPreventionService } from './replay-prevention.service';
import { ThrottleService } from './throttle.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SamlAssertionCache])],
  providers: [ClientAuthGuard, ReplayPreventionService, ThrottleService],
  exports: [ClientAuthGuard, ReplayPreventionService, ThrottleService],
})
export class SecurityModule {}
