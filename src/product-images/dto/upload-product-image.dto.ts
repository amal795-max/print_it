import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

function formInteger({ value }: { value: unknown }): unknown {
  return typeof value === 'string' && value.length > 0 && !/\D/.test(value)
    ? Number(value)
    : value;
}

export class UploadProductImageDto {
  @ApiPropertyOptional({ maxLength: 180, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(180)
  altText?: string | null;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Transform(formInteger)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}
