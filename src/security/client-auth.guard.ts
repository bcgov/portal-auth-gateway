import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { AppRegistryService } from '../app-registry/app-registry.service';

/**
 * Guard that validates HTTP Basic authentication against the app registry.
 *
 * On success, sets `request.clientId` to the authenticated app ID.
 * Throws UnauthorizedException on any validation failure.
 */
@Injectable()
export class ClientAuthGuard implements CanActivate {
  constructor(private readonly appRegistry: AppRegistryService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { clientId?: string }>();

    const authHeader = request.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Basic ')) {
      throw new UnauthorizedException(
        'Missing or invalid Authorization header',
      );
    }

    const base64Credentials = authHeader.slice('Basic '.length).trim();
    let clientId: string;
    let clientSecret: string;

    try {
      const decoded = Buffer.from(base64Credentials, 'base64').toString('utf8');
      const colonIndex = decoded.indexOf(':');
      if (colonIndex === -1) {
        throw new Error('Malformed credentials');
      }
      clientId = decoded.slice(0, colonIndex);
      clientSecret = decoded.slice(colonIndex + 1);
    } catch {
      throw new UnauthorizedException('Invalid Basic credentials encoding');
    }

    const app = this.appRegistry.getApp(clientId);
    if (!app) {
      throw new UnauthorizedException('Invalid client credentials');
    }

    if (!app.enabled) {
      throw new UnauthorizedException('Invalid client credentials');
    }

    const valid = await this.appRegistry.validateClientCredentials(
      clientId,
      clientSecret,
    );
    if (!valid) {
      throw new UnauthorizedException('Invalid client credentials');
    }

    request.clientId = clientId;
    return true;
  }
}
