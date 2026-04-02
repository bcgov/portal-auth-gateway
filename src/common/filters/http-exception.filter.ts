import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

/**
 * Global exception filter for all exceptions.
 *
 * For HttpException instances: logs a warning for 4xx and an error for 5xx,
 * then returns a structured JSON error response with the exception's status and message.
 *
 * For unexpected non-HttpException errors: logs the full error and returns a
 * generic 500 Internal Server Error response.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { correlationId?: string }>();

    const correlationId = request.correlationId ?? 'unknown';
    const path = request.url;

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();

      const exceptionResponse = exception.getResponse();
      const message =
        typeof exceptionResponse === 'string'
          ? exceptionResponse
          : ((exceptionResponse as { message?: string }).message ??
            exception.message);

      if (statusCode < 500) {
        this.logger.warn(
          `HTTP ${statusCode} on ${path} [correlationId=${correlationId}]: ${message}`,
        );
      } else {
        this.logger.error(
          `HTTP ${statusCode} on ${path} [correlationId=${correlationId}]: ${message}`,
        );
      }

      response.status(statusCode).json({
        statusCode,
        message,
        timestamp: new Date().toISOString(),
        correlationId,
      });
    } else {
      this.logger.error(
        `Unhandled exception on ${path} [correlationId=${correlationId}]`,
        exception,
      );

      response.status(500).json({
        statusCode: 500,
        message: 'Internal Server Error',
        timestamp: new Date().toISOString(),
        correlationId,
      });
    }
  }
}
