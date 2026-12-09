import { Transform } from 'class-transformer';
import { IsInt, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { formInteger } from './custom-request.dto.js';

export class CustomRequestMessagesPageDto {
  @Transform(formInteger)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page = 1;

  @Transform(formInteger)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class CreateCustomRequestMessageDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  // Match PostgreSQL char_length even for emoji presentation sequences.
  @Matches(/^[^\0\uD800-\uDFFF]{1,2000}$/u, {
    message: 'text must contain 1 to 2000 valid characters after trimming',
  })
  text!: string;

  @IsUUID()
  clientMessageId!: string;
}
