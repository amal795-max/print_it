import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdminController } from './authentication/admin.controller.js';
import { AuthenticationController } from './authentication/authentication.controller.js';
import { AuthenticationService } from './authentication/authentication.service.js';
import { configureHttp } from './http.config.js';

describe('HTTP API v1', () => {
  const registration = {
    fullName: 'Jane Doe',
    email: 'user@example.com',
    phone: '+14155552671',
    password: 'Str0ng!Pass',
  };
  const registrationResult = {
    message: 'Registration successful',
    email: registration.email,
  };
  const register = vi.fn().mockResolvedValue(registrationResult);
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthenticationController, AdminController],
      providers: [
        {
          provide: AuthenticationService,
          useValue: {
            register,
            verifyOtp: vi
              .fn()
              .mockResolvedValue({ message: 'Email verified successfully' }),
            resendOtp: vi
              .fn()
              .mockResolvedValue({
                message: 'A new OTP has been sent to your email',
              }),
            login: vi.fn().mockResolvedValue({ email: registration.email }),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('registers under /api/v1 and rejects role before calling the service', async () => {
    const http = request(app.getHttpServer());
    await http
      .post('/api/v1/auth/register')
      .send(registration)
      .expect(201, registrationResult);
    expect(register).toHaveBeenCalledExactlyOnceWith(registration);

    const rejected = await http
      .post('/api/v1/auth/register')
      .send({ ...registration, role: 'ADMIN' })
      .expect(400);
    expect(rejected.body.error.message).toContain(
      'property role should not exist',
    );
    expect(register).toHaveBeenCalledTimes(1);

    await http.post('/api/auth/register').send(registration).expect(404);
    await http.post('/api/v1/v1/auth/register').send(registration).expect(404);
  });

  it('routes OTP, login, and protected requests through the v1 controllers', async () => {
    const http = request(app.getHttpServer());
    const { email, password } = registration;
    await http
      .post('/api/v1/auth/verify-otp')
      .send({ email, otp: '123456' })
      .expect(200);
    await http.post('/api/v1/auth/resend-otp').send({ email }).expect(200);
    await http.post('/api/v1/auth/login').send({ email, password }).expect(200);
    await http.post('/api/v1/auth/logout').expect(401);
    await http.get('/api/v1/auth/me').expect(401);
    await http.get('/api/v1/admin/users').expect(401);
    await http.get('/api/v1/auth/csrf-token').expect(404);
  });

  it('serves Swagger at /api/docs with v1 paths and the registration contract', async () => {
    const http = request(app.getHttpServer());
    await http.get('/api/docs').expect(200);
    await http.get('/api/v1/docs').expect(404);
    const { body } = await http.get('/api/docs-json').expect(200);

    expect(body.servers).toEqual([expect.objectContaining({ url: '/api/v1' })]);
    expect(
      Object.fromEntries(
        Object.entries(body.paths).map(([path, operations]) => [
          path,
          Object.keys(operations as object),
        ]),
      ),
    ).toEqual({
      '/auth/register': ['post'],
      '/auth/verify-otp': ['post'],
      '/auth/resend-otp': ['post'],
      '/auth/login': ['post'],
      '/auth/logout': ['post'],
      '/auth/me': ['get'],
      '/admin/users': ['get'],
    });
    expect(
      body.paths['/auth/register'].post.requestBody.content['application/json']
        .schema,
    ).toMatchObject({
      additionalProperties: false,
      required: ['fullName', 'email', 'phone', 'password'],
      properties: {
        fullName: expect.any(Object),
        email: expect.any(Object),
        phone: expect.any(Object),
        password: expect.any(Object),
      },
    });
    expect(
      body.paths['/auth/register'].post.requestBody.content['application/json']
        .schema.properties,
    ).not.toHaveProperty('role');
  });
});
