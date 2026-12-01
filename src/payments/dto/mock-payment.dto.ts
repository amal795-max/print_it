import { IsIn } from 'class-validator';

export type MockPaymentScenario = 'SUCCESS' | 'FAILURE';

export class MockPaymentDto {
  @IsIn(['SUCCESS', 'FAILURE'])
  testScenario!: MockPaymentScenario;
}
