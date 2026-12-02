import {
  BadRequestException,
  ValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import type { ValidationError } from 'class-validator';
import { CsrfGuard } from './authentication/guards/csrf.guard.js';
import { GlobalExceptionFilter } from './common/global.exception.filter.js';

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

/** Keep OpenAPI paths relative to the `/api/v1` server entry. */
function normalizeSwaggerPaths(document: OpenAPIObject): void {
  document.paths = Object.fromEntries(
    Object.entries(document.paths).map(([path, value]) => [
      path.replace(/^\/api\/v1/, '').replace(/^\/v1/, '') || '/',
      value,
    ]),
  );
}

export async function configureHttp(
  app: INestApplication,
  frontendUrl = 'http://localhost:3001',
): Promise<void> {
  app.enableCors({
    origin: frontendUrl,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalGuards(new CsrfGuard());
  app.useGlobalPipes(
    new ValidationPipe({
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
  const customManufacturingPaths = new Set([
    '/custom-requests',
    '/custom-requests/{id}',
    '/custom-requests/{id}/attachments/{attachmentId}/content',
    '/admin/custom-requests',
    '/admin/custom-requests/{id}',
    '/admin/custom-requests/{id}/quotes',
    '/quotes/{id}',
    '/quotes/{id}/shipping-preview',
    '/orders',
    '/orders/{id}',
    '/orders/{id}/payment-attempts',
  ]);
  document.paths = Object.fromEntries(
    Object.entries(document.paths).filter(
      ([path]) =>
        path.startsWith('/auth/') ||
        path.startsWith('/categories') ||
        path === '/admin/users' ||
        customManufacturingPaths.has(path),
    ),
  );
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: true });
}
