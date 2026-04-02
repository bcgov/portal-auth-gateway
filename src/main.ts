import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import cookieParser = require('cookie-parser');
import { AppModule } from './app.module';
import { CorrelationIdInterceptor } from './common/interceptors/correlation-id.interceptor';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule);

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Global correlation ID interceptor and exception filter
  app.useGlobalInterceptors(new CorrelationIdInterceptor());
  app.useGlobalFilters(new AllExceptionsFilter());

  // Cookie parser middleware
  app.use(cookieParser());

  const configService = app.get(ConfigService);
  const environment = configService.get<string>('environment');

  // Swagger / OpenAPI — development and staging only
  if (environment !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('BC Gov Authentication Gateway')
      .setDescription(
        'Centralized authentication gateway supporting SAML (BCeID) and OIDC (BC Services Card) for BC Government applications.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api-docs', app, document);
  }

  const port = configService.get<number>('port')!;

  await app.listen(port);
  logger.log(`Authentication Gateway running on port ${port}`);
}

void bootstrap();
