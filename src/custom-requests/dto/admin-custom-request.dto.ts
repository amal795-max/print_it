import {
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { CustomRequestStatus } from '../custom-request.entity.js';
import { CustomRequestsPageDto } from './custom-request.dto.js';

export class AdminCustomRequestsPageDto extends CustomRequestsPageDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFO', 'REJECTED', 'QUOTED'])
  status?: CustomRequestStatus;
}

export class AdminReviewCustomRequestDto {
  @IsIn(['UNDER_REVIEW', 'NEEDS_INFO', 'REJECTED'])
  status!: 'UNDER_REVIEW' | 'NEEDS_INFO' | 'REJECTED';

  @ValidateIf(
    (body: AdminReviewCustomRequestDto, value) =>
      body.status === 'NEEDS_INFO' || value !== undefined,
  )
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  @Matches(/^(?=[\s\S]*\S)[^\0\uD800-\uDFFF]*$/u)
  reviewNote?: string;

  @ValidateIf(
    (body: AdminReviewCustomRequestDto, value) =>
      body.status === 'REJECTED' || value !== undefined,
  )
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  @Matches(/^(?=[\s\S]*\S)[^\0\uD800-\uDFFF]*$/u)
  rejectionReason?: string;
}
