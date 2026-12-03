import { IsIn } from 'class-validator';

export class CancelOrderDto {
  @IsIn(['CANCELLED'])
  status!: 'CANCELLED';
}
