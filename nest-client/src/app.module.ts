import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { ExternalNotificationsModule } from './external-notifications/external-notifications.module.js';
import { ExternalPaymentsModule } from './external-payments/external-payments.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { ResilienceModule } from './resilience/resilience.module.js';
import { degradedPlugin } from './resilience/degraded.plugin.js';
import { PlatformModule } from './platform/platform.module.js';
import { PlatformAdminModule } from './platform-admin/platform-admin.module.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { RestaurantModule } from './restaurant/restaurant.module.js';
import { RoomsModule } from './rooms/rooms.module.js';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      playground: true,
      introspection: true,
      formatError: (error) => {
        const originalError = error.extensions?.originalError as any;
        const message =
          originalError?.message ||
          (typeof originalError === 'string' ? originalError : null) ||
          error.message;

        return {
          message: Array.isArray(message) ? message[0] : message,
          code: error.extensions?.code,
        };
      },
      context: ({ req }: { req: any }) => ({ req }),
      plugins: [degradedPlugin],
    }),
    AuthModule,
    RoomsModule,
    ReservationsModule,
    PaymentsModule,
    InvoicesModule,
    NotificationsModule,
    ExternalPaymentsModule,
    ExternalNotificationsModule,
    RestaurantModule,
    PlatformModule,
    MessagingModule,
    ResilienceModule,
    PlatformAdminModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}