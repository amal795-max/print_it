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

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Print It API')
    .setDescription(
      'RESTful API for a 3D-printing platform for small parts and household replacement components. Runtime docs are generated from implemented Nest controllers. The canonical target contract is maintained in docs/api/openapi.yaml.',
    )
    .setVersion('1.0.0')
    .addServer('/api/v1', 'Current server (local or public tunnel)')
    .addCookieAuth(
      'sid',
      {
        type: 'apiKey',
        in: 'cookie',
        name: 'sid',
        description:
          'Signed HttpOnly session cookie. SameSite is Strict. Secure is enabled in production.',
      },
      'SessionCookie',
    )
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
        description:
          'Token from GET /auth/csrf-token. Fetch a fresh token after login.',
      },
      'CsrfToken',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  normalizeSwaggerPaths(document);
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: true });
}
