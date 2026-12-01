import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { QuoteDecisionDto } from './quote-decision.dto.js';

const address = {
  recipientName: 'Ahmad Mohammad',
  phone: '0912345678',
  city: 'Damascus',
  details: 'Al Mazzeh, building 12, floor 2',
};
const acceptance = {
  status: 'ACCEPTED',
  shippingAddress: address,
  expectedShippingFee: '300.00',
};

function errors(input: object) {
  return validateSync(plainToInstance(QuoteDecisionDto, input), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

describe('QuoteDecisionDto', () => {
  it('accepts only the two canonical decision shapes', () => {
    expect(errors(acceptance)).toEqual([]);
    expect(errors({ status: 'DECLINED' })).toEqual([]);
    expect(errors({ status: 'ACCEPTED' })).not.toEqual([]);
    expect(
      errors({ status: 'DECLINED', shippingAddress: address }),
    ).not.toEqual([]);
    expect(errors({ status: 'PENDING' })).not.toEqual([]);
  });

  it('requires an exact SYP amount on acceptance and rejects it on decline', () => {
    for (const expectedShippingFee of [
      undefined,
      null,
      300,
      '300',
      '300.0',
      '300.000',
      '0300.00',
      '-1.00',
      '300.00 ',
      '10000000000.00',
    ]) {
      expect(errors({ ...acceptance, expectedShippingFee })).toMatchObject([
        { property: 'expectedShippingFee' },
      ]);
    }
    expect(errors({ ...acceptance, expectedShippingFee: '0.00' })).toEqual([]);
    expect(
      errors({ status: 'DECLINED', expectedShippingFee: '300.00' }),
    ).toMatchObject([{ property: 'expectedShippingFee' }]);
  });

  it('requires complete bounded address strings and rejects unknown fields', () => {
    for (const shippingAddress of [
      { ...address, recipientName: 'A' },
      { ...address, phone: '1234' },
      { ...address, city: 'C' },
      { ...address, details: 'abc' },
      { ...address, details: 'valid', street: 'not canonical' },
    ]) {
      expect(errors({ ...acceptance, shippingAddress })).not.toEqual([]);
    }
    expect(
      errors({
        ...acceptance,
        total: '1.00',
      }),
    ).not.toEqual([]);
  });

  it('accepts both map coordinates or neither and validates their ranges', () => {
    expect(
      errors({
        ...acceptance,
        shippingAddress: { ...address, latitude: 33.503, longitude: 36.25 },
      }),
    ).toEqual([]);
    for (const coordinates of [
      { latitude: 33.5 },
      { longitude: 36.25 },
      { latitude: null, longitude: 36.25 },
      { latitude: 91, longitude: 36.25 },
      { latitude: 33.5, longitude: -181 },
      { latitude: '33.5', longitude: 36.25 },
    ]) {
      expect(
        errors({
          ...acceptance,
          shippingAddress: { ...address, ...coordinates },
        }),
      ).not.toEqual([]);
    }
  });
});
