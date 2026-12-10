import {
  BadRequestException,
  RequestMethod,
  ValidationPipe,
  VersioningType,
  type ArgumentMetadata,
  type INestApplication,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { ValidationError } from 'class-validator';
import type { Request, RequestHandler } from 'express';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { parse } from 'yaml';
import { accountResponsePath } from './authentication/account-response.js';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './authentication/dto/account.dto.js';
import { GlobalExceptionFilter } from './common/global.exception.filter.js';
import { LoggingInterceptor } from './common/interceptor/logging.interceptor.js';

const validationCodes: Record<string, string> = {
  whitelistValidation: 'UNEXPECTED_FIELD',
  isString: 'INVALID_TYPE',
  isEmail: 'INVALID_FORMAT',
  isUuid: 'INVALID_FORMAT',
  isUUID: 'INVALID_FORMAT',
  matches: 'INVALID_FORMAT',
  minLength: 'MIN_LENGTH',
  maxLength: 'MAX_LENGTH',
  bcryptPasswordLength: 'INVALID_FORMAT',
};

const favoriteProductPath = /^\/api\/v1\/favorites\/products\/[^/]+\/?$/i;
const adminAnalyticsOverviewPath = /^\/api\/v1\/admin\/analytics\/overview\/?$/i;
const accountBodies = new Set([
  UpdateProfileDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
]);

class HttpValidationPipe extends ValidationPipe {
  override transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<unknown> {
    if (
      metadata.type === 'body' &&
      metadata.metatype &&
      accountBodies.has(metadata.metatype) &&
      value &&
      typeof value === 'object'
    ) {
      // Nest and class-transformer strip these keys before the whitelist runs.
      const fields = Object.keys(value)
        .filter((field) =>
          ['__proto__', 'prototype', 'constructor'].includes(field),
        )
        .map((field) => ({
          field,
          code: 'UNEXPECTED_FIELD',
          message: `property ${field} should not exist`,
        }));
      if (fields.length) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: { fields },
        });
      }
    }
    return super.transform(value, metadata);
  }
}

function parseBodyFor(mediaType: string) {
  return (incoming: IncomingMessage) => {
    const request = incoming as Request;
    const isFavoriteWrite =
      (request.method === 'PUT' || request.method === 'DELETE') &&
      favoriteProductPath.test(request.path);
    return !isFavoriteWrite && Boolean(request.is(mediaType));
  };
}

function validationFields(
  errors: ValidationError[],
  prefix = '',
): Array<{ field: string; code: string; message: string }> {
  return errors.flatMap(({ property, constraints, children }) => {
    const field = prefix ? `${prefix}.${property}` : property;
    return [
      ...Object.entries(constraints ?? {}).map(([constraint, message]) => ({
        field,
        code: validationCodes[constraint] ?? 'INVALID_VALUE',
        message,
      })),
      ...validationFields(children ?? [], field),
    ];
  });
}

export async function configureHttp(
  app: INestApplication,
  frontendUrl = 'http://localhost:3001',
): Promise<void> {
  const setCacheControl: RequestHandler = (request, response, next) => {
    if (accountResponsePath.test(request.path))
      response.setHeader('Cache-Control', 'no-store');
    if (adminAnalyticsOverviewPath.test(request.path))
      response.setHeader('Cache-Control', 'private, no-store');
    next();
  };
  app.use(setCacheControl);
  app.enableCors({
    origin: frontendUrl,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });
  if (app.getHttpAdapter().getType() === 'express') {
    // Favorites writes reject bodies after the guards, even if a body is malformed.
    // Keep Nest's standard parsers for routes that accept these media types.
    const expressApp = app as NestExpressApplication;
    expressApp.useBodyParser('json', {
      type: parseBodyFor('application/json'),
    });
    expressApp.useBodyParser('urlencoded', {
      extended: true,
      type: parseBodyFor('application/x-www-form-urlencoded'),
    });
  }

  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'media/:key', method: RequestMethod.GET },
      // Ops-only Prometheus scrape target (gated by METRICS_ENABLED).
      { path: 'metrics', method: RequestMethod.GET },
    ],
  });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());
  app.useGlobalPipes(
    new HttpValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors: ValidationError[]) =>
        new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: { fields: validationFields(errors) },
        }),
    }),
  );

  const swaggerFile = new URL('../swagger.yaml', import.meta.url);
  const document = parse(await readFile(swaggerFile, 'utf8')) as OpenAPIObject;
  const adminCatalogPaths = new Set([
    '/admin/categories',
    '/admin/categories/{id}',
    '/admin/products',
    '/admin/products/{id}',
    '/admin/products/{id}/variants',
    '/admin/variants/{id}',
    '/admin/products/{id}/images',
    '/admin/products/{id}/images/{imageId}',
  ]);
  const customManufacturingPaths = new Set([
    '/custom-requests',
    '/custom-requests/{id}',
    '/custom-requests/{id}/messages',
    '/custom-requests/{id}/attachments/{attachmentId}/content',
    '/admin/custom-requests',
    '/admin/custom-requests/{id}',
    '/admin/custom-requests/{id}/messages',
    '/admin/custom-requests/{id}/quotes',
    '/quotes/{id}',
    '/quotes/{id}/shipping-preview',
    '/orders',
    '/orders/{id}',
    '/orders/{id}/payment-attempts',
    '/admin/orders',
    '/admin/orders/{id}',
  ]);
  const notificationPaths = new Set([
    '/notifications',
    '/notifications/unread-count',
    '/notifications/{id}/read',
    '/notifications/read-all',
  ]);
  document.paths = Object.fromEntries(
    Object.entries(document.paths).filter(
      ([path]) =>
        path.startsWith('/auth/') ||
        path.startsWith('/categories') ||
        path === '/favorites' ||
        path === '/favorites/products/{productId}' ||
        path.startsWith('/products') ||
        path === '/media/{key}' ||
        path === '/admin/users' ||
        path === '/admin/analytics/overview' ||
        adminCatalogPaths.has(path) ||
        customManufacturingPaths.has(path) ||
        notificationPaths.has(path),
    ),
  );
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: true });
}
