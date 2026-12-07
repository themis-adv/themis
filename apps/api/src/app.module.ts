import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './common/auth.guard';
import { CommonModule } from './common/common.module';
import { HealthController } from './health.controller';
import { NotificationsController } from './notifications/notifications.controller';
import { OrgController } from './org/org.controller';
import { OrgService } from './org/org.service';

@Module({
  imports: [CommonModule, ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN ?? 300) }], skipIf: () => process.env.THROTTLE_DISABLED === '1' })],
  controllers: [HealthController, AuthController, OrgController, NotificationsController],
  providers: [
    AuthService,
    OrgService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
