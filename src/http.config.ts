import {
  ValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import { SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { GlobalExceptionFilter } from './common/global.exception.filter.js';

export async function configureHttp(app: INestApplication): Promise<void> {
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerFile = new URL('../swagger.yaml', import.meta.url);
  const document = parse(await readFile(swaggerFile, 'utf8')) as OpenAPIObject;
  // The legacy file also contains proposed routes that this app does not serve.
  document.paths = Object.fromEntries(
    Object.entries(document.paths).filter(
      ([path]) => path.startsWith('/auth/') || path === '/admin/users',
    ),
  );
  SwaggerModule.setup('docs', app, document, { useGlobalPrefix: true });
}
