import { setTimeout as delay } from 'node:timers/promises';

const maxRetryMs = 60_000;

export function retryDelay(header, attempt, now = Date.now()) {
  if (header && /^\d+$/.test(header)) return Number(header) * 1000;
  const date = header ? Date.parse(header) : NaN;
  return Number.isFinite(date) ? Math.max(0, date - now) : 2000 * 2 ** attempt;
}

export function targetOrigin(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'Use an HTTPS backend origin or an HTTP loopback origin, without credentials or a path',
    );
  }
  return { origin: url.origin, local };
}

export class CatalogHttp {
  #cookie = new Map();
  #csrf;
  #lastRequest = 0;

  constructor({ origin, local, apply, report = console.log }) {
    this.origin = origin;
    this.local = local;
    this.apply = apply;
    this.report = report;
  }

  async login(email, password) {
    this.#csrf = (await this.api('/auth/csrf-token')).csrfToken;
    const { user } = await this.api('/auth/login', {
      method: 'POST',
      json: { email, password },
    });
    if (user?.role !== 'ADMIN' || user.isVerified !== true) {
      throw new Error('Use an existing verified administrator account');
    }
    this.#csrf = (await this.api('/auth/csrf-token')).csrfToken;
  }

  async api(path, { method = 'GET', json, form, idempotencyKey, requireHeader } = {}) {
    if (method !== 'GET' && path !== '/auth/login' && !this.apply) {
      throw new Error('Catalog writes require --apply');
    }
    const headers = new Headers({ Accept: 'application/json' });
    if (method !== 'GET') {
      if (!this.#csrf || !this.#cookie.size)
        throw new Error('Session cookie or CSRF token missing');
      headers.set('X-CSRF-Token', this.#csrf);
    }
    if (json !== undefined) headers.set('Content-Type', 'application/json');
    if (idempotencyKey !== undefined)
      headers.set('Idempotency-Key', idempotencyKey);
    const body = json === undefined ? form : JSON.stringify(json);
    const response = await this.#request(
      new URL('/api/v1' + path, this.origin),
      {
        method,
        headers,
        body,
      },
      true,
      `${method} ${path}`,
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `${method} ${path} returned HTTP ${response.status}. Resolve the error and rerun to resume.`,
      );
    }
    if (requireHeader && response.headers.get(requireHeader[0]) !== requireHeader[1]) {
      await response.body?.cancel();
      throw new Error(`The backend does not advertise ${requireHeader[0]}: ${requireHeader[1]}`);
    }
    return response.status === 204 ? undefined : response.json();
  }

  async imageState(image, asset, draft) {
    const url = new URL(image.url, this.origin);
    if (
      url.username ||
      url.password ||
      (url.protocol !== 'https:' && url.origin !== this.origin)
    ) {
      throw new Error('Unsupported catalog image URL');
    }
    const response = await this.#request(
      url,
      {
        headers: new Headers({
          Accept: 'image/webp',
          'Cache-Control': 'no-cache',
        }),
      },
      draft && url.origin === this.origin,
      `media check for ${image.id}`,
    );
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return 'missing';
    }
    if (
      response.status !== 200 ||
      response.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase() !== 'image/webp' ||
      !response.body
    ) {
      await response.body?.cancel();
      throw new Error(
        `Could not verify WebP media for ${image.id} (HTTP ${response.status})`,
      );
    }

    // An exact match to the prevalidated asset verifies the whole image and bounds memory.
    let offset = 0;
    for await (const chunk of response.body) {
      const expected = asset.bytes.subarray(offset, offset + chunk.length);
      if (!expected.equals(chunk))
        throw new Error(`Unexpected image bytes for ${image.id}`);
      offset += chunk.length;
    }
    if (offset !== asset.bytes.length)
      throw new Error(`Incomplete image bytes for ${image.id}`);
    return 'working';
  }

  async #request(url, { headers, ...options }, session, label) {
    for (let attempt = 0; ; attempt++) {
      if (!this.local)
        await delay(Math.max(0, this.#lastRequest + 650 - Date.now()));
      this.#lastRequest = Date.now();
      headers.delete('Cookie');
      if (session && this.#cookie.size) {
        headers.set('Cookie', [...this.#cookie.values()].join('; '));
      }
      let response;
      try {
        response = await fetch(url, {
          ...options,
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new Error(
          `${label} failed or timed out. Rerun to inspect the current state.`,
        );
      }
      if (session) {
        for (const header of response.headers.getSetCookie()) {
          const [pair, ...attributes] = header.split(';');
          const name = pair.split('=', 1)[0];
          if (
            attributes.some((a) => a.trim().toLowerCase() === 'secure') &&
            url.protocol !== 'https:'
          )
            continue;
          if (attributes.some((a) => /^\s*max-age=0\s*$/i.test(a)))
            this.#cookie.delete(name);
          else this.#cookie.set(name, pair);
        }
      }
      if (response.status !== 429) return response;
      const wait = retryDelay(response.headers.get('retry-after'), attempt);
      await response.body?.cancel();
      if (attempt === 5 || wait > maxRetryMs) {
        throw new Error(
          `${label} is rate limited. Wait for the limit to reset, then rerun.`,
        );
      }
      this.report(`${label} rate limited. Retrying in ${wait} ms.`);
      await delay(wait);
    }
  }
}
