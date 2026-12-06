import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AuthEmail } from './auth-email.decorator.js';
import { AuthPassword } from './auth-password.decorator.js';
import { AuthPhone, authPhonePattern } from './auth-phone.decorator.js';

export class RegisterDto {
  @ApiProperty({ minLength: 2, maxLength: 150, example: 'Demo Customer' })
  @IsString()
  @MinLength(2, { message: 'Full name must be at least 2 characters' })
  @MaxLength(150)
  fullName!: string;

  @AuthEmail()
  email!: string;

  @ApiProperty({
    minLength: 7,
    maxLength: 20,
    pattern: authPhonePattern.source,
    example: '+963912345678',
  })
  @AuthPhone()
  phone!: string;

  @AuthPassword()
  password!: string;
}
