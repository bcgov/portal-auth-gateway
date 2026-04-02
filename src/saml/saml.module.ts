import { Module } from '@nestjs/common';
import { AppRegistryModule } from '../app-registry/app-registry.module';
import { SessionModule } from '../session/session.module';
import { SamlController } from './saml.controller';
import { SamlService } from './saml.service';

@Module({
  imports: [AppRegistryModule, SessionModule],
  controllers: [SamlController],
  providers: [SamlService],
  exports: [SamlService],
})
export class SamlModule {}
