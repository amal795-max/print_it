import type { Response } from 'express';
import type { Cookie } from 'express-session';

export function clearSessionCookie(response: Response, cookie: Cookie): void {
  const { path, domain, secure, httpOnly, sameSite } = cookie;
  response.clearCookie(process.env.SESSION_NAME ?? 'sid', {
    path,
    domain,
    secure: secure === true,
    httpOnly,
    sameSite,
  });
}
