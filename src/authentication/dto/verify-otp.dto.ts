import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { AuthEmail } from './auth-email.decorator.js';

export class VerifyOtpDto {
  @AuthEmail()
  email!: string;

  @ApiProperty({ pattern: '^\\d{6}$', example: '482910' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be a 6-digit code' })
  otp!: string;
}
