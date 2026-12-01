import { Type } from 'class-transformer';
import {
  IsIn,
  registerDecorator,
  ValidateNested,
  type ValidationArguments,
} from 'class-validator';
import { sypAmountPattern } from '../../common/syp-money.js';
import { ShippingAddressDto } from '../../orders/dto/shipping-address.dto.js';

export type QuoteDecision = 'ACCEPTED' | 'DECLINED';

function QuoteDecisionAddress(): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'quoteDecisionAddress',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate(value: unknown, { object }: ValidationArguments) {
          const { status } = object as Partial<QuoteDecisionDto>;
          if (status === 'ACCEPTED') {
            return (
              value !== null &&
              typeof value === 'object' &&
              !Array.isArray(value)
            );
          }
          if (status === 'DECLINED') return value === undefined;
          return true;
        },
        defaultMessage: ({ object }: ValidationArguments) =>
          (object as Partial<QuoteDecisionDto>).status === 'DECLINED'
            ? 'shippingAddress must not be provided when declining a quote'
            : 'shippingAddress is required when accepting a quote',
      },
    });
  };
}

function ExpectedShippingFee(): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'expectedShippingFee',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate(value: unknown, { object }: ValidationArguments) {
          const { status } = object as Partial<QuoteDecisionDto>;
          if (status === 'ACCEPTED') {
            return typeof value === 'string' && sypAmountPattern.test(value);
          }
          return status !== 'DECLINED' || value === undefined;
        },
        defaultMessage: ({ object }: ValidationArguments) =>
          (object as Partial<QuoteDecisionDto>).status === 'DECLINED'
            ? 'expectedShippingFee must not be provided when declining a quote'
            : 'expectedShippingFee is required when accepting a quote and must be a non-negative SYP decimal with two places',
      },
    });
  };
}

export class QuoteDecisionDto {
  @IsIn(['ACCEPTED', 'DECLINED'])
  status!: QuoteDecision;

  @QuoteDecisionAddress()
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress?: ShippingAddressDto;

  @ExpectedShippingFee()
  expectedShippingFee?: string;
}
