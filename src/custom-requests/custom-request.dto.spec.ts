import { parseMeasurements } from './custom-request.dto.js';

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
