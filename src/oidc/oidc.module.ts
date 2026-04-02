import { Module } from '@nestjs/common';
import { AppRegistryModule } from '../app-registry/app-registry.module';
import { SessionModule } from '../session/session.module';
import { OidcController } from './oidc.controller';
import { OidcService } from './oidc.service';

@Module({
  imports: [AppRegistryModule, SessionModule],
  controllers: [OidcController],
  providers: [OidcService],
  exports: [OidcService],
})
export class OidcModule {}
