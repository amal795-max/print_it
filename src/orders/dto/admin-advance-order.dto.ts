import { IsIn } from 'class-validator';

export const adminAdvanceOrderStatuses = [
  'IN_PROGRESS',
  'READY_FOR_DELIVERY',
  'SHIPPED',
  'DELIVERED',
] as const;

export type AdminAdvanceOrderStatus =
  (typeof adminAdvanceOrderStatuses)[number];

export class AdminAdvanceOrderDto {
  @IsIn(adminAdvanceOrderStatuses)
  status!: AdminAdvanceOrderStatus;
}
