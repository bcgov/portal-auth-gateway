import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { TokenService } from './token.service';

@ApiTags('Discovery')
@Controller('.well-known')
export class DiscoveryController {
  constructor(private readonly tokenService: TokenService) {}

  @Get('openid-configuration')
  @ApiOperation({ summary: 'OpenID Connect Discovery document' })
  getDiscovery(): Record<string, unknown> {
    return this.tokenService.getDiscoveryDocument();
  }
}
