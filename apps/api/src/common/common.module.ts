import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { DbService } from './db.service';
import { MailService } from './mail.service';
import { NotificationsService } from '../notifications/notifications.service';

@Global()
@Module({ providers: [DbService, AuditService, MailService, NotificationsService], exports: [DbService, AuditService, MailService, NotificationsService] })
export class CommonModule {}
