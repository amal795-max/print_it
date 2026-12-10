import { MailerModule } from '@nestjs-modules/mailer';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminAnalyticsModule } from './admin-analytics/admin-analytics.module.js';
import { AuthenticationModule } from './authentication/authentication.module.js';
import { sessionGuardProviders } from './authentication/guards/session-guard.providers.js';
import { databaseConfig } from './config/database.config.js';
import { mailConfig } from './config/mail.config.js';
import { CustomRequestsModule } from './custom-requests/custom-requests.module.js';
import { foundationEntities } from './database/foundation-entities.js';
import { CategoriesModule } from './catalog/categories/categories.module.js';
import { FavoritesModule } from './catalog/favorites/favorites.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { QuotesModule } from './quotes/quotes.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { ProductImagesModule } from './product-images/product-images.module.js';
import { ProductVariantsModule } from './product-variants/product-variants.module.js';
import { ProductsModule } from './products/products.module.js';
import { MonitoringModule } from './monitoring/monitoring.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      envFilePath: ['.env'],
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 100,
      },
    ]),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: databaseConfig,
    }),
    TypeOrmModule.forFeature(foundationEntities),
    MailerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: mailConfig,
    }),
    AuthenticationModule,
    AdminAnalyticsModule,
    CustomRequestsModule,
    CategoriesModule,
    FavoritesModule,
    QuotesModule,
    OrdersModule,
    NotificationsModule,
    PaymentsModule,
    ProductsModule,
    ProductVariantsModule,
    ProductImagesModule,
    RealtimeModule,
    MonitoringModule.register(),
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    ...sessionGuardProviders,
  ],
})
export class AppModule {}
