import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { AuthEmail } from './auth-email.decorator.js';

const PASSWORD_PATTERN =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

export class RegisterDto {
  @IsString()
  @MinLength(2, { message: 'Full name must be at least 2 characters' })
  @MaxLength(150)
  fullName!: string;

  @AuthEmail()
  email!: string;

  @IsString()
  @MinLength(3, { message: 'Phone must be at least 3 characters' })
  @MaxLength(30)
  phone!: string;

  @IsString()
  @Matches(PASSWORD_PATTERN, {
    message:
      'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character',
  })
  password!: string;
}
