import { AuthEmail } from './auth-email.decorator.js';

export class ResendOtpDto {
  @AuthEmail()
  email!: string;
}
