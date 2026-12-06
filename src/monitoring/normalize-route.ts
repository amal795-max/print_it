import type { Request } from 'express';

const UUID_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Low-cardinality HTTP route label. Prefer Express route templates; never use
 * raw URLs, query strings, or path parameter values.
 */
export function normalizeHttpRoute(request: Request): string {
  const routePath = request.route?.path;
  const template =
    typeof routePath === 'string'
      ? routePath
      : Array.isArray(routePath)
        ? routePath.find((path): path is string => typeof path === 'string')
        : undefined;

  if (template && template.length > 0) {
    const base = (request.baseUrl ?? '').replace(/\/$/, '');
    const path = template.startsWith('/') ? template : `/${template}`;
    const combined = `${base}${path}`.replace(/\/{2,}/g, '/') || '/';
    return combined.length > 180 ? 'overflow' : combined;
  }

  // Unmatched routes (404 before handler): collapse IDs to avoid cardinality.
  const pathOnly = (request.path || '/').split('?')[0] || '/';
  const collapsed = pathOnly
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      if (UUID_SEGMENT.test(segment)) return ':id';
      if (/^\d+$/.test(segment)) return ':id';
      if (segment.length > 64) return ':id';
      return segment;
    })
    .join('/');
  return collapsed.length > 180 ? 'overflow' : collapsed || '/';
}
