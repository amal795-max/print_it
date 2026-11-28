import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, MaxLength } from 'class-validator';

export function AuthEmail() {
  return applyDecorators(
    Transform(
      ({ value }) => (typeof value === 'string' ? value.trim() : value),
      {
        toClassOnly: true,
      },
    ),
    IsEmail({}, { message: 'Invalid email address' }),
    MaxLength(255),
  );
}
