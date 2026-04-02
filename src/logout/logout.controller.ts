import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Redirect,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { LogoutService } from './logout.service';
import { getClientIp } from '../common/utils/get-client-ip';

@ApiTags('Logout')
@Controller('auth/logout')
export class LogoutController {
  constructor(
    private readonly logoutService: LogoutService,
    private readonly appRegistryService: AppRegistryService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Logout and destroy the current session' })
  async logout(
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: Record<string, unknown>,
  ): Promise<void> {
    const opaqueToken =
      (req.cookies as Record<string, string> | undefined)?.auth_token ??
      (body?.token as string | undefined);

    const ipAddress = getClientIp(req);

    const userAgent = req.headers['user-agent'] ?? null;

    let redirectUrl = '/';

    if (opaqueToken) {
      const result = await this.logoutService.logout(
        opaqueToken,
        ipAddress,
        userAgent,
      );

      if (result) {
        const app = this.appRegistryService.getApp(result.appId);
        if (app?.logoutUris && app.logoutUris.length > 0) {
          redirectUrl = app.logoutUris[0];
        }
      }
    }

    res.clearCookie('auth_token');
    res.redirect(redirectUrl);
  }

  @Get('callback')
  @Redirect()
  @ApiOperation({ summary: 'Single Logout (SLO) callback' })
  sloCallback(@Query('app_id') appId: string): {
    url: string;
    statusCode: number;
  } {
    let redirectUrl = '/';

    if (appId) {
      const app = this.appRegistryService.getApp(appId);
      if (app?.logoutUris && app.logoutUris.length > 0) {
        redirectUrl = app.logoutUris[0];
      }
    }

    return { url: redirectUrl, statusCode: 302 };
  }
}
