import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as jose from 'jose';
import { TokenService } from './token.service';

@ApiTags('Discovery')
@Controller('.well-known')
export class JwksController {
  constructor(private readonly tokenService: TokenService) {}

  @Get('jwks.json')
  @ApiOperation({
    summary: 'JSON Web Key Set — public keys for JWT verification',
  })
  getJwks(): { keys: jose.JWK[] } {
    return this.tokenService.getJwks();
  }
}
