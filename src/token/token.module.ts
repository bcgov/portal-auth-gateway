import { Module } from '@nestjs/common';
import { TokenService } from './token.service';
import { TokenController } from './token.controller';
import { IntrospectController } from './introspect.controller';
import { JwksController } from './jwks.controller';
import { DiscoveryController } from './discovery.controller';
import { SessionModule } from '../session/session.module';
import { AppRegistryModule } from '../app-registry/app-registry.module';

@Module({
  imports: [SessionModule, AppRegistryModule],
  controllers: [
    TokenController,
    IntrospectController,
    JwksController,
    DiscoveryController,
  ],
  providers: [TokenService],
  exports: [TokenService],
})
export class TokenModule {}
