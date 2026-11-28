import { IsString, MinLength } from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';
import { AuthEmail } from './auth-email.decorator.js';
import { RegisterDto } from './register.dto.js';

export class LoginDto {
  @AuthEmail()
  email!: string;

  @IsString()
  @MinLength(1, { message: 'Password is required' })
  password!: string;
}

export class UpdateAuthenticationDto extends PartialType(RegisterDto) {}
