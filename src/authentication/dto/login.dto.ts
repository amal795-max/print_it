import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';
import { AuthEmail } from './auth-email.decorator.js';
import { RegisterDto } from './register.dto.js';

export class LoginDto {
  @AuthEmail()
  email!: string;

  @ApiProperty({
    minLength: 8,
    maxLength: 128,
    example: 'LocalDemoPass123!',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

export class UpdateAuthenticationDto extends PartialType(RegisterDto) {}
