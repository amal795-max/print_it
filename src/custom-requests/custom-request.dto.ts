import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  MAX_PREFERENCE_LENGTH,
  type CustomRequestType,
  type MeasurementsMm,
} from './custom-request.entity.js';

function formInteger({ value }: { value: unknown }): unknown {
  return typeof value === 'string' && value.length > 0 && !/\D/.test(value)
    ? Number(value)
    : value;
}

function trimPreference({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateCustomRequestDto {
  @IsIn(['BROKEN_PART', 'FROM_IMAGE'])
  type!: CustomRequestType;

  @IsString()
  @MinLength(3)
  @MaxLength(180)
  @Matches(/^[^\0]*$/u)
  title!: string;

  @IsString()
  @MinLength(15)
  @MaxLength(5000)
  @Matches(/^[^\0]*$/u)
  description!: string;

  @Transform(formInteger)
  @IsInt()
  @Min(1)
  @Max(100)
  quantity!: number;

  @Transform(trimPreference)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[^\p{Cc}]+$/u)
  @MaxLength(MAX_PREFERENCE_LENGTH)
  preferredMaterial?: string;

  @Transform(trimPreference)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[^\p{Cc}]+$/u)
  @MaxLength(MAX_PREFERENCE_LENGTH)
  preferredColor?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  measurementsJson?: string;
}

export class CustomRequestsPageDto {
  @Transform(formInteger)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page = 1;

  @Transform(formInteger)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

const dimensions = new Set([
  'lengthMm',
  'widthMm',
  'heightMm',
  'thicknessMm',
  'holeDiameterMm',
]);

function isMeasurements(value: unknown): value is MeasurementsMm {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  return Object.entries(value).every(([key, field]: [string, unknown]) => {
    if (key === 'notes') {
      return (
        typeof field === 'string' &&
        !/[\0\uD800-\uDFFF]/u.test(field) &&
        [...field].length <= 1000
      );
    }
    return (
      dimensions.has(key) &&
      typeof field === 'number' &&
      Number.isFinite(field) &&
      field > 0 &&
      field <= 2000
    );
  });
}

export function parseMeasurements(json?: string): MeasurementsMm | null {
  if (json === undefined) return null;

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw invalidMeasurements();
  }
  if (!isMeasurements(value)) throw invalidMeasurements();
  return value;
}

function invalidMeasurements(): BadRequestException {
  return new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Validation failed',
    details: {
      fields: [
        {
          field: 'measurementsJson',
          code: 'INVALID_VALUE',
          message: 'Expected a Measurements JSON object with dimensions in mm',
        },
      ],
    },
  });
}
