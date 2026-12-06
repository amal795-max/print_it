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
        baseUrl: '/customer@example.test',
        path: '/11111111-1111-4111-8111-111111111111',
        route: { path: '/api/v1/products/:id' },
      }),
    );
    expect(route).toBe('/api/v1/products/:id');
  });

  it('uses a fixed label for unmatched user-supplied paths', () => {
    const route = normalizeHttpRoute(
      request({
        path: '/api/v1/unknown/customer@example.test/22222222-2222-4222-8222-222222222222/9',
      }),
    );
    expect(route).toBe('unmatched');
  });

  it('never keeps query strings', () => {
    const route = normalizeHttpRoute(
      request({
        path: '/api/v1/products?search=secret',
        route: { path: '/api/v1/products' },
      }),
    );
    expect(route).toBe('/api/v1/products');
  });
});
