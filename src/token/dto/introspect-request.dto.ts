import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class IntrospectRequestDto {
  @ApiProperty({ description: 'The token to introspect' })
  @IsString()
  token!: string;
}
