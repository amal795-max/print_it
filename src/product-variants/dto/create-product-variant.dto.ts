import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { FulfillmentMode } from '../product-variant.entity.js';

const MONEY_PATTERN = /^(0|[1-9][0-9]{0,9})\.[0-9]{2}$/;

export class CreateProductVariantDto {
  @ApiProperty({ minLength: 3, maxLength: 80, example: 'KNOB-PETG-BLK' })
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  sku!: string;

  @ApiProperty({ minLength: 2, maxLength: 80, example: 'PETG' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  material!: string;

  @ApiProperty({ minLength: 2, maxLength: 60, example: 'Black' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  color!: string;

  @ApiPropertyOptional({ default: true })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ enum: ['IN_STOCK', 'MADE_TO_ORDER'], example: 'IN_STOCK' })
  @IsEnum(['IN_STOCK', 'MADE_TO_ORDER'] as const)
  fulfillmentMode!: FulfillmentMode;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  stockQuantity?: number;

  @ApiPropertyOptional({
    minimum: 1,
    nullable: true,
    description: 'Required for MADE_TO_ORDER; must be null for IN_STOCK',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsInt()
  @Min(1)
  estimatedProductionDays?: number | null;

  @ApiProperty({
    pattern: MONEY_PATTERN.source,
    example: '150.00',
  })
  @IsString()
  @Matches(MONEY_PATTERN, {
    message: 'price must be a decimal string with two places (e.g. 150.00)',
  })
  price!: string;

  @ApiPropertyOptional({
    nullable: true,
    pattern: MONEY_PATTERN.source,
    example: '80.00',
    description: 'Internal estimated cost per unit. ADMIN ONLY.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @Matches(MONEY_PATTERN, {
    message: 'unitCost must be a decimal string with two places (e.g. 80.00)',
  })
  unitCost?: string | null;
}
