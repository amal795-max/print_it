import { IsString, Matches } from 'class-validator';
import { AuthEmail } from './auth-email.decorator.js';

export class VerifyOtpDto {
  @AuthEmail()
  email!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be a 6-digit code' })
  otp!: string;
}
