export const MATERIAL_PREFERENCES = [
  'PLA',
  'PETG',
  'TPU',
  'OTHER',
  'NOT_SURE',
] as const;

export const COLOR_PREFERENCES = [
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
] as const;

export type MaterialPreference = (typeof MATERIAL_PREFERENCES)[number];
export type ColorPreference = (typeof COLOR_PREFERENCES)[number];
