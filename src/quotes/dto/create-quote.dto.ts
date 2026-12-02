import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { sypAmountPattern } from '../../common/syp-money.js';

const postgresTextPattern = /^[^\0\uD800-\uDFFF]*$/u;

export class CreateQuoteDto {
  @IsInt()
  @Min(1)
  @Max(100)
  quantity!: number;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Matches(postgresTextPattern)
  material!: string;

  @IsString()
  @Matches(sypAmountPattern)
  unitPrice!: string;

  @IsInt()
  @Min(1)
  @Max(90)
  estimatedProductionDays!: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(2000)
  @Matches(postgresTextPattern)
  notes?: string;

  @IsOptional()
  @IsString()
  @Matches(sypAmountPattern)
  estimatedCost?: string | null;
}
