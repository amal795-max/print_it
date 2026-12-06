import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { normalizeHttpRoute } from './normalize-route.js';

function request(partial: Partial<Request>): Request {
  return partial as Request;
}

describe('normalizeHttpRoute', () => {
  it('prefers Express route templates over raw path values', () => {
    const route = normalizeHttpRoute(
      request({
        baseUrl: '/api/v1/products',
        path: '/11111111-1111-4111-8111-111111111111',
        route: { path: '/:id' },
      }),
    );
    expect(route).toBe('/api/v1/products/:id');
  });

  it('collapses UUID and numeric segments when unmatched', () => {
    const route = normalizeHttpRoute(
      request({
        path: '/api/v1/orders/22222222-2222-4222-8222-222222222222/items/9',
      }),
    );
    expect(route).toBe('/api/v1/orders/:id/items/:id');
  });

  it('never keeps query strings', () => {
    const route = normalizeHttpRoute(
      request({
        path: '/api/v1/products?search=secret',
        route: { path: '/' },
        baseUrl: '/api/v1/products',
      }),
    );
    expect(route).not.toContain('search');
    expect(route).not.toContain('?');
  });
});
