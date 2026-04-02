import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { RateLimitService } from './rate-limit.service';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly rateLimitService: RateLimitService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { clientId?: string }>();
    const response = context.switchToHttp().getResponse<Response>();

    let key: string;
    let limit: number;

    if (request.path.includes('/introspect')) {
      key = `introspect:app:${request.clientId ?? 'unknown'}`;
      limit = this.rateLimitService.getIntrospectPerAppLimit();
    } else {
      key = `auth:ip:${request.ip ?? 'unknown'}`;
      limit = this.rateLimitService.getAuthPerIpLimit();
    }

    const result = await this.rateLimitService.checkLimit(key, limit);

    response.setHeader('X-RateLimit-Limit', limit);
    response.setHeader('X-RateLimit-Remaining', result.remaining);

    if (!result.allowed) {
      response.setHeader('Retry-After', result.retryAfterSeconds);
      throw new HttpException(
        'Too Many Requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
