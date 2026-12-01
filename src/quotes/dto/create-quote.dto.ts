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

const moneyPattern = /^(0|[1-9][0-9]{0,9})\.[0-9]{2}$/;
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
  @Matches(moneyPattern)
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
  @Matches(moneyPattern)
  estimatedCost?: string | null;
}
