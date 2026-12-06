// Match Express's case-insensitive paths, including optional trailing slashes.
export const accountResponsePath =
  /^\/api\/v1\/auth\/(?:me|change-password|forgot-password|reset-password)\/?$/i;
