import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AttachmentsController } from './attachments/attachments.controller';
import { AttachmentsService } from './attachments/attachments.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { CasesController } from './cases/cases.controller';
import { CasesService } from './cases/cases.service';
import { AuthGuard } from './common/auth.guard';
import { CommonModule } from './common/common.module';
import { ContactsController } from './contacts/contacts.controller';
import { ContactsService } from './contacts/contacts.service';
import { CrmController } from './crm/crm.controller';
import { CrmService } from './crm/crm.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { CalendarService } from './deadlines/calendar.service';
import { DeadlinesController } from './deadlines/deadlines.controller';
import { DeadlinesService } from './deadlines/deadlines.service';
import { PublicationsController } from './publications/publications.controller';
import { PublicationsService } from './publications/publications.service';
import { PublicationsWorker } from './publications/publications.worker';
import { AgendaController } from './agenda/agenda.controller';
import { AgendaService } from './agenda/agenda.service';
import { RecurrenceWorker } from './tasks/recurrence.worker';
import { DeadlineAlertsWorker } from './deadlines/alerts.worker';
import { TasksController } from './tasks/tasks.controller';
import { TasksService } from './tasks/tasks.service';
import { WorkflowsService } from './tasks/workflows.service';
import { AiController } from './ai/ai.controller';
import { AiService } from './ai/ai.service';
import { DocumentsController } from './documents/documents.controller';
import { DocumentsService } from './documents/documents.service';
import { SharesService } from './documents/shares.service';
import { TemplatesService } from './documents/templates.service';
import { ContractsController } from './contracts/contracts.controller';
import { ContractsService } from './contracts/contracts.service';
import { BillingService } from './finance/billing.service';
import { FinanceController, TimesheetController } from './finance/finance.controller';
import { FinanceService } from './finance/finance.service';
import { FinanceWorker } from './finance/finance.worker';
import { TimesheetService } from './finance/timesheet.service';
import { LegalAiService } from './ai/legal-ai.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { ClosureController } from './closure/closure.controller';
import { ClosureService } from './closure/closure.service';
import { LgpdController } from './lgpd/lgpd.controller';
import { LgpdService } from './lgpd/lgpd.service';
import { Fase5Worker } from './saas/fase5.worker';
import { PortalController } from './portal/portal.controller';
import { PortalService } from './portal/portal.service';
import { PortalClientService } from './portal/portal-client.service';
import { ProvidersController } from './providers/providers.controller';
import { ProvidersService } from './providers/providers.service';
import { HealthController } from './health.controller';
import { IntegrationsController } from './integrations/integrations.controller';
import { MonitoringWorker } from './integrations/monitoring.worker';
import { NotificationsController } from './notifications/notifications.controller';
import { OrgController } from './org/org.controller';
import { OrgService } from './org/org.service';
import { ProcessesController } from './processes/processes.controller';
import { ProcessesService } from './processes/processes.service';
import { SaasController } from './saas/saas.controller';
import { SaasService } from './saas/saas.service';
import { ObservabilityService } from './saas/observability.service';
import { PublicApiController } from './saas/public-api.controller';

@Module({
  imports: [
    CommonModule,
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN ?? 300) }], skipIf: () => process.env.THROTTLE_DISABLED === '1' }),
  ],
  controllers: [
    PortalController, ReportsController, ClosureController, LgpdController,
    HealthController, AuthController, OrgController, NotificationsController, ContactsController, CrmController,
    CasesController, ProcessesController, IntegrationsController, DashboardController, AttachmentsController, DeadlinesController, PublicationsController, TasksController, AgendaController, AiController, DocumentsController,
    ContractsController, ProvidersController, FinanceController, TimesheetController,
    SaasController, PublicApiController,
  ],
  providers: [
    AuthService, OrgService, ContactsService, CrmService, CasesService, ProcessesService, MonitoringWorker, AttachmentsService, DeadlinesService, CalendarService, PublicationsService, PublicationsWorker, TasksService, WorkflowsService, RecurrenceWorker, DeadlineAlertsWorker, AgendaService, AiService, DocumentsService, TemplatesService, SharesService,
    ContractsService, ProvidersService, FinanceService, BillingService, TimesheetService, FinanceWorker,
    SaasService, ObservabilityService, Fase5Worker, PortalService, PortalClientService, LegalAiService, ReportsService, ClosureService, LgpdService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
