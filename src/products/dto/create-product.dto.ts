import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreateProductDto {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    example: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  categoryId?: string | null;

  @ApiProperty({
    minLength: 3,
    maxLength: 180,
    example: 'Replacement washer handle',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(180)
  title!: string;

  @ApiProperty({
    minLength: 10,
    example: 'Durable 3D-printed replacement handle',
  })
  @IsString()
  @MinLength(10)
  description!: string;

  @ApiPropertyOptional({ example: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
