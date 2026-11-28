import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  registerDecorator,
} from 'class-validator';
import { AuthEmail } from './auth-email.decorator.js';

const PASSWORD_PATTERN =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

function BcryptPasswordLength(): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'bcryptPasswordLength',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          Buffer.byteLength(value, 'utf8') <= 72 &&
          Buffer.from(value).toString('utf8') === value,
        defaultMessage: () =>
          'Password must be valid UTF-8 and at most 72 bytes',
      },
    });
  };
}

export class RegisterDto {
  @IsString()
  @MinLength(2, { message: 'Full name must be at least 2 characters' })
  @MaxLength(150)
  fullName!: string;

  @AuthEmail()
  email!: string;

  @IsString()
  @MinLength(7)
  @MaxLength(20)
  phone!: string;

  @IsString()
  @MaxLength(128)
  @BcryptPasswordLength()
  @Matches(PASSWORD_PATTERN, {
    message:
      'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character',
  })
  password!: string;
}
