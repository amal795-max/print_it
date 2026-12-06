import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const authPhonePattern = /^\+?[0-9]+$/u;

export function AuthPhone() {
  return applyDecorators(
    IsString(),
    MinLength(7),
    MaxLength(20),
    Matches(authPhonePattern, {
      message:
        'Phone must contain ASCII digits with an optional leading plus sign',
    }),
  );
}
