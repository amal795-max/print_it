import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateCustomRequestDto,
  parseMeasurements,
} from './custom-request.dto.js';

describe('CreateCustomRequestDto preferences', () => {
  const input = {
    type: 'FROM_IMAGE',
    title: 'Replacement part',
    description: 'Make a replacement from the attached photo.',
    quantity: '1',
  };

  it.each(['PLA', 'PETG', 'TPU', 'OTHER', 'NOT_SURE'])(
    'accepts material %s with color omitted',
    (preferredMaterial) => {
      const dto = plainToInstance(CreateCustomRequestDto, {
        ...input,
        preferredMaterial,
      });
      expect(validateSync(dto)).toEqual([]);
      expect(dto.preferredMaterial).toBe(preferredMaterial);
    },
  );

  it.each([
    'BLACK',
    'WHITE',
    'GRAY',
    'RED',
    'BLUE',
    'GREEN',
    'YELLOW',
    'SILVER',
    'MULTICOLOR',
    'OTHER',
    'NOT_SURE',
  ])('accepts color %s with material omitted', (preferredColor) => {
    const dto = plainToInstance(CreateCustomRequestDto, {
      ...input,
      preferredColor,
    });
    expect(validateSync(dto)).toEqual([]);
    expect(dto.preferredColor).toBe(preferredColor);
  });
});

describe('parseMeasurements', () => {
  it('accepts omitted and partial measurements with numeric millimeter values', () => {
    expect(parseMeasurements()).toBeNull();
    expect(parseMeasurements('{}')).toEqual({});
    expect(
      parseMeasurements('{"lengthMm":0.2,"widthMm":2000,"notes":"قطعة 📐"}'),
    ).toEqual({ lengthMm: 0.2, widthMm: 2000, notes: 'قطعة 📐' });
    expect(
      parseMeasurements(JSON.stringify({ notes: '📐'.repeat(1000) })),
    ).toEqual({ notes: '📐'.repeat(1000) });
  });

  it.each([
    '',
    '{',
    'null',
    '[]',
    'true',
    '"text"',
    '{"lengthMm":0}',
    '{"widthMm":2001}',
    '{"heightMm":"12"}',
    '{"thicknessMm":1e999}',
    '{"holeDiameterMm":null}',
    '{"notes":{}}',
    '{"notes":"\\u0000"}',
    '{"notes":"\\ud800"}',
    '{"unexpected":12}',
    '{"__proto__":{"notes":"hidden"}}',
    JSON.stringify({ notes: '📐'.repeat(1001) }),
  ])('rejects %s as an invalid measurement object', (json) => {
    expect(() => parseMeasurements(json)).toThrow('Validation failed');
  });
});
