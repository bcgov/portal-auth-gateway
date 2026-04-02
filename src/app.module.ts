import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import configuration from './config/configuration';
import { configValidationSchema } from './config/validation';
import { RedisModule } from './redis/redis.module';
import { AuditModule } from './audit/audit.module';
import { AppRegistryModule } from './app-registry/app-registry.module';
import { SessionModule } from './session/session.module';
import { TokenModule } from './token/token.module';
import { SecurityModule } from './security/security.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { SamlModule } from './saml/saml.module';
import { OidcModule } from './oidc/oidc.module';
import { LogoutModule } from './logout/logout.module';
import { HealthModule } from './health/health.module';
import { MetricsModule } from './metrics/metrics.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema: configValidationSchema,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('database.host'),
        port: config.get<number>('database.port'),
        username: config.get<string>('database.username'),
        password: config.get<string>('database.password'),
        database: config.get<string>('database.database'),
        autoLoadEntities: true,
        synchronize: false,
        migrations: ['dist/migrations/*.js'],
        migrationsRun: true,
      }),
    }),
    RedisModule,
    AuditModule,
    AppRegistryModule,
    SessionModule,
    TokenModule,
    SecurityModule,
    RateLimitModule,
    SamlModule,
    OidcModule,
    LogoutModule,
    HealthModule,
    MetricsModule,
  ],
})
export class AppModule {}
