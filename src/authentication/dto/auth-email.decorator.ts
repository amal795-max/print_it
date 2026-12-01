import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, MaxLength } from 'class-validator';

export function AuthEmail() {
  return applyDecorators(
    ApiProperty({
      format: 'email',
      maxLength: 255,
      example: 'demo.customer@example.com',
    }),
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
