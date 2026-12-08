import {
  Controller,
  Get,
  type INestApplication,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Public } from '../authentication/public.decorator.js';
import { sessionGuardProviders } from '../authentication/guards/session-guard.providers.js';
import { SessionIdentityService } from '../authentication/session-identity.service.js';
import { configureHttp } from '../http.config.js';
import { UsersService } from '../users/users.service.js';
import { MonitoringModule } from './monitoring.module.js';

@Controller('probe')
@Public()
class ProbeController {
  @Get('ok')
  ok() {
    return { ok: true };
  }

  @Get('boom')
  boom() {
    throw new NotFoundException({
      code: 'NOT_FOUND',
      message: 'missing',
      details: {},
    });
  }

  @Get(':id')
  byId(@Param('id') id: string) {
    return { id };
  }
}

describe('Monitoring HTTP', () => {
  describe('when METRICS_ENABLED is unset', () => {
    let app: INestApplication;

    beforeAll(async () => {
      vi.stubEnv('METRICS_ENABLED', '');
      vi.stubEnv('METRICS_TOKEN', '');
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }]),
          MonitoringModule.register(),
        ],
        controllers: [ProbeController],
        providers: [
          ...sessionGuardProviders,
          SessionIdentityService,
          { provide: UsersService, useValue: {} },
        ],
      }).compile();
      app = module.createNestApplication({ logger: false });
      await configureHttp(app);
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
      vi.unstubAllEnvs();
    });

    it('does not expose /metrics and keeps probe routes working', async () => {
      await request(app.getHttpServer()).get('/metrics').expect(404);
      await request(app.getHttpServer()).get('/api/v1/probe/ok').expect(200);
    });
  });

  describe('when METRICS_ENABLED=true', () => {
    const token = `metrics-test-${randomUUID()}`;
    let app: INestApplication;

    beforeAll(async () => {
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('METRICS_ENABLED', 'true');
      vi.stubEnv('METRICS_TOKEN', token);
      vi.stubEnv('RENDER', '');
      vi.stubEnv('ORDER_NOTIFICATIONS_ENABLED', 'false');
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }]),
          MonitoringModule.register(),
        ],
        controllers: [ProbeController],
        providers: [
          ...sessionGuardProviders,
          SessionIdentityService,
          { provide: UsersService, useValue: {} },
        ],
      }).compile();
      app = module.createNestApplication({ logger: false });
      await configureHttp(app);
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
      vi.unstubAllEnvs();
    });

    it('requires the metrics bearer token', async () => {
      const { body } = await request(app.getHttpServer())
        .get('/metrics')
        .expect(401);
      expect(body.error.code).toBe('METRICS_UNAUTHORIZED');
      await request(app.getHttpServer())
        .get('/metrics')
        .set('Authorization', 'Bearer incorrect-token')
        .expect(401);
    });

    it('exposes Prometheus text and records success/error with normalized routes', async () => {
      const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      await request(app.getHttpServer()).get('/api/v1/probe/ok').expect(200);
      await request(app.getHttpServer()).get('/api/v1/probe/boom').expect(404);
      await request(app.getHttpServer())
        .get(`/api/v1/probe/${idA}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/probe/${idB}`)
        .expect(200);
      const missingPath = 'customer@example.test';
      await request(app.getHttpServer())
        .get(`/api/v1/missing/${missingPath}?token=private-query`)
        .expect(404);

      const metrics = await request(app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(metrics.headers['content-type']).toMatch(/text\/plain/);
      expect(metrics.headers['cache-control']).toBe('no-store');
      const body = String(metrics.text);
      expect(body).toContain('# HELP print_it_http_requests_total');
      expect(body).toContain('print_it_http_request_duration_seconds_bucket');
      expect(body).toContain('print_it_process_resident_memory_bytes');
      expect(body).toContain('print_it_nodejs_eventloop_lag_seconds');
      expect(body).toMatch(
        /print_it_http_requests_total\{method="GET",route="\/api\/v1\/probe\/ok",status_code="200"\} [1-9]/,
      );
      expect(body).toMatch(
        /print_it_http_requests_total\{method="GET",route="\/api\/v1\/probe\/boom",status_code="404"\} [1-9]/,
      );
      expect(body).toContain('route="/api/v1/probe/:id"');
      expect(body).toContain('route="unmatched",status_code="404"');
      expect(body).not.toContain('route="/metrics"');
      expect(body).not.toContain(idA);
      expect(body).not.toContain(idB);
      expect(body).not.toContain(missingPath);
      expect(body).not.toContain('private-query');
      expect(body).not.toContain(token);
      expect(body).not.toContain('Authorization');
      expect(body).toContain('print_it_bullmq_jobs_waiting 0');
    });
  });
});
