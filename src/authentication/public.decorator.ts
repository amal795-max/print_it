import { SetMetadata } from '@nestjs/common';

export const PUBLIC_KEY = 'auth:public';

/** Exempts a route from session authentication. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
