import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  NotContains,
  ValidateIf,
} from 'class-validator';
import { AuthEmail } from './auth-email.decorator.js';
import {
  AuthPassword,
  BcryptPasswordLength,
} from './auth-password.decorator.js';
import { AuthPhone } from './auth-phone.decorator.js';
import { VerifyOtpDto } from './verify-otp.dto.js';

export class UpdateProfileDto {
  // If both fields are missing, validate fullName as required.
  @ValidateIf(
    (profile: UpdateProfileDto, value: unknown) =>
      value !== undefined || profile.phone === undefined,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  @Matches(/\S/u, {
    message: 'Full name must contain a non-whitespace character',
  })
  @NotContains('\0', { message: 'Full name must not contain null bytes' })
  fullName?: string;

  @ValidateIf(
    (_profile: UpdateProfileDto, value: unknown) => value !== undefined,
  )
  @AuthPhone()
  phone?: string;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @BcryptPasswordLength()
  currentPassword!: string;

  @AuthPassword()
  newPassword!: string;
}

export class ForgotPasswordDto {
  @AuthEmail()
  email!: string;
}

export class ResetPasswordDto extends VerifyOtpDto {
  @AuthPassword()
  newPassword!: string;
}
