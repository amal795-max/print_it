import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import type { Server } from 'node:http';
import { AppModule } from './app.module.js';
import { createSessionMiddleware } from './config/session.config.js';
import { configureHttp } from './http.config.js';
import { isMetricsEnabled } from './monitoring/monitoring.env.js';
import { RealtimeServer } from './realtime/realtime.server.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  app.use(helmet());
  const sessionMiddleware = await createSessionMiddleware(configService);
  app.use(sessionMiddleware);

  if (configService.get<string>('NODE_ENV') === 'production') {
    const httpAdapter = app.getHttpAdapter();
    httpAdapter.getInstance().set('trust proxy', 1);
  }

  app.enableShutdownHooks();
  await configureHttp(app, configService.get<string>('FRONTEND_URL'));
  app
    .get(RealtimeServer)
    .attach(app.getHttpServer() as Server, sessionMiddleware);

  const port = configService.get<string>('PORT') ?? process.env.PORT ?? '3003';
  await app.listen(port);

  console.log(`Application is running on: http://localhost:${port}/api/v1`);
  console.log(`Swagger Docs available at: http://localhost:${port}/api/docs`);
  if (isMetricsEnabled()) {
    console.log(
      `Prometheus metrics (local/ops only): http://localhost:${port}/metrics`,
    );
  }
}

void bootstrap();
