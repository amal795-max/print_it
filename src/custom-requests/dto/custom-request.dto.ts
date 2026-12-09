import { BadRequestException } from '@nestjs/common';
import { PartialType, PickType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  COLOR_PREFERENCES,
  MATERIAL_PREFERENCES,
  type ColorPreference,
  type MaterialPreference,
} from '../custom-request-preferences.js';
import type {
  CustomRequestType,
  MeasurementsMm,
} from '../custom-request.entity.js';

export function formInteger({ value }: { value: unknown }): unknown {
  return typeof value === 'string' && value.length > 0 && !/\D/.test(value)
    ? Number(value)
    : value;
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

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(MATERIAL_PREFERENCES)
  preferredMaterial?: MaterialPreference;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(COLOR_PREFERENCES)
  preferredColor?: ColorPreference;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  measurementsJson?: string;
}

export class ResubmitCustomRequestDto extends PartialType(
  PickType(CreateCustomRequestDto, [
    'title',
    'description',
    'quantity',
    'measurementsJson',
  ] as const),
  { skipNullProperties: false },
) {
  @IsIn(['SUBMITTED'])
  status!: 'SUBMITTED';

  @Transform(({ value }: { value: unknown }) => {
    const ids = Array.isArray(value) ? value : [value];
    return ids.map((id: unknown) =>
      typeof id === 'string' ? id.toLowerCase() : id,
    );
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  removeAttachmentIds?: string[];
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
