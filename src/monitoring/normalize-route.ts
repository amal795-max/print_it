import type { Request } from 'express';

/**
 * Nest registers full Express route templates. Both the URL and Express baseUrl
 * can contain request-supplied values.
 */
export function normalizeHttpRoute(request: Request): string {
  const routePath = request.route?.path;
  const template =
    typeof routePath === 'string'
      ? routePath
      : Array.isArray(routePath)
        ? routePath.find((path): path is string => typeof path === 'string')
        : undefined;

  // Nest registers its final 404 handler as an Express wildcard route.
  if (!template?.startsWith('/') || template.includes('*')) return 'unmatched';
  return template.length > 180 ? 'overflow' : template;
}
