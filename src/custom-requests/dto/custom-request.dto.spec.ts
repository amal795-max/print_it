import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AdminReviewCustomRequestDto } from './admin-custom-request.dto.js';
import {
  CreateCustomRequestDto,
  parseMeasurements,
  ResubmitCustomRequestDto,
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

describe('ResubmitCustomRequestDto', () => {
  const attachmentId = 'c7363772-17d0-41f9-805e-903e4709c757';
  const dto = (input: object) =>
    plainToInstance(ResubmitCustomRequestDto, {
      status: 'SUBMITTED',
      ...input,
    });

  it('accepts optional edits and normalizes a single multipart removal UUID', () => {
    expect(validateSync(dto({}))).toEqual([]);
    const updated = dto({
      quantity: '3',
      removeAttachmentIds: attachmentId.toUpperCase(),
    });
    expect(validateSync(updated)).toEqual([]);
    expect(updated).toMatchObject({
      quantity: 3,
      removeAttachmentIds: [attachmentId],
    });
  });

  it.each([
    { status: 'NEEDS_INFO' },
    { title: null },
    { quantity: '1.5' },
    { measurementsJson: false },
    { preferredMaterial: 'PLA' },
    { preferredColor: 'BLACK' },
    { removeAttachmentIds: null },
    { removeAttachmentIds: [attachmentId, attachmentId.toUpperCase()] },
  ])('rejects invalid resubmission input %j', (input) => {
    expect(
      validateSync(dto(input), { whitelist: true, forbidNonWhitelisted: true }),
    ).not.toEqual([]);
  });
});

describe('AdminReviewCustomRequestDto', () => {
  const errors = (input: object) =>
    validateSync(plainToInstance(AdminReviewCustomRequestDto, input));

  it.each([
    { status: 'UNDER_REVIEW' },
    { status: 'NEEDS_INFO', reviewNote: 'Width' },
    { status: 'REJECTED', rejectionReason: 'x'.repeat(2000) },
  ])('accepts documented review input for $status', (input) => {
    expect(errors(input)).toEqual([]);
  });

  it.each([
    { status: 'QUOTED' },
    { status: 'NEEDS_INFO', reviewNote: null },
    { status: 'NEEDS_INFO', reviewNote: '   \t ' },
    { status: 'NEEDS_INFO', reviewNote: 'width\0' },
    { status: 'REJECTED', rejectionReason: 'x'.repeat(2001) },
  ])('rejects invalid review input %j', (input) => {
    expect(errors(input)).not.toEqual([]);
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
