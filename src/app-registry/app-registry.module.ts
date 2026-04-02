import { Global, Module } from '@nestjs/common';
import { AppRegistryService } from './app-registry.service';

@Global()
@Module({
  providers: [AppRegistryService],
  exports: [AppRegistryService],
})
export class AppRegistryModule {}
