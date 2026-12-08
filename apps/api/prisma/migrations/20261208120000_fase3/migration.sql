-- CreateTable
CREATE TABLE "Attachment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoredOab" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "uf" TEXT NOT NULL,
    "lawyerName" TEXT,
    "lawyerUserId" UUID,
    "source" TEXT NOT NULL DEFAULT 'djen',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "statusReason" TEXT,
    "lastCaptureAt" TIMESTAMP(3),
    "lastCaptureOkAt" TIMESTAMP(3),
    "capturedUntil" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoredOab_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Publication" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT,
    "oabId" UUID,
    "availableAt" DATE NOT NULL,
    "publishedAt" DATE,
    "court" TEXT,
    "organ" TEXT,
    "kind" TEXT,
    "docType" TEXT,
    "className" TEXT,
    "cnj" TEXT,
    "processNumberRaw" TEXT,
    "text" TEXT NOT NULL,
    "link" TEXT,
    "recipients" JSONB NOT NULL DEFAULT '[]',
    "lawyers" JSONB NOT NULL DEFAULT '[]',
    "raw" JSONB,
    "contentHash" TEXT NOT NULL,
    "processId" UUID,
    "suggestedProcessId" UUID,
    "linkStatus" TEXT NOT NULL DEFAULT 'nao_vinculada',
    "linkedById" UUID,
    "linkedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'recebida',
    "assigneeId" UUID,
    "reviewerId" UUID,
    "risk" TEXT NOT NULL DEFAULT 'normal',
    "readAt" TIMESTAMP(3),
    "treatedAt" TIMESTAMP(3),
    "treatedById" UUID,
    "treatmentNote" TEXT,
    "notes" TEXT,
    "relation" TEXT NOT NULL DEFAULT 'nova',
    "relatedId" UUID,
    "relationReason" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Publication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarEntry" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "court" TEXT,
    "locality" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "createdById" UUID NOT NULL,
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deadline" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "processId" UUID,
    "caseId" UUID,
    "publicationId" UUID,
    "title" TEXT NOT NULL,
    "procedure" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "eventDate" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "doubled" BOOLEAN NOT NULL DEFAULT false,
    "doubledReason" TEXT,
    "court" TEXT,
    "locality" TEXT,
    "legalBasis" TEXT,
    "suggestedDate" DATE,
    "calculatedDate" DATE,
    "calcStatus" TEXT NOT NULL DEFAULT 'provisorio',
    "calculation" JSONB NOT NULL DEFAULT '{}',
    "validatedDate" DATE,
    "validatedById" UUID,
    "validatedAt" TIMESTAMP(3),
    "validationNote" TEXT,
    "internalDate" DATE,
    "status" TEXT NOT NULL DEFAULT 'aberto',
    "requireReview" BOOLEAN NOT NULL DEFAULT true,
    "responsibleId" UUID NOT NULL,
    "reviewerId" UUID,
    "readyAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" UUID,
    "reviewNote" TEXT,
    "protocol" JSONB,
    "needsRecalc" BOOLEAN NOT NULL DEFAULT false,
    "recalcReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Deadline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeadlineVersion" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "deadlineId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeadlineVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "caseId" UUID,
    "processId" UUID,
    "publicationId" UUID,
    "deadlineId" UUID,
    "eventId" UUID,
    "assigneeId" UUID NOT NULL,
    "participantIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" UUID NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "startAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'a_fazer',
    "accepted" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "approverId" UUID,
    "approvalStatus" TEXT,
    "approvedAt" TIMESTAMP(3),
    "effortMinutes" INTEGER,
    "blockedReason" TEXT,
    "dependsOn" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recurrenceId" UUID,
    "cycleKey" TEXT,
    "workflowRunId" UUID,
    "workflowStep" TEXT,
    "completedAt" TIMESTAMP(3),
    "completionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskChecklistItem" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "critical" BOOLEAN NOT NULL DEFAULT false,
    "assigneeId" UUID,
    "position" INTEGER NOT NULL DEFAULT 0,
    "doneAt" TIMESTAMP(3),
    "doneById" UUID,

    CONSTRAINT "TaskChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskComment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskRecurrence" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "assigneeId" UUID NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "caseId" UUID,
    "processId" UUID,
    "freq" TEXT NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "weekday" INTEGER,
    "monthDay" INTEGER,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "maxCount" INTEGER,
    "businessDaysOnly" BOOLEAN NOT NULL DEFAULT true,
    "dueTime" TEXT NOT NULL DEFAULT '18:00',
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "generatedCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskRecurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowTemplate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "version" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowRun" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "caseId" UUID,
    "processId" UUID,
    "startedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "location" TEXT,
    "room" TEXT,
    "link" TEXT,
    "court" TEXT,
    "modality" TEXT,
    "agenda" TEXT,
    "caseId" UUID,
    "processId" UUID,
    "contactId" UUID,
    "publicationId" UUID,
    "responsibleId" UUID NOT NULL,
    "participantIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'agendado',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "minutes" JSONB,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarFeed" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "CalendarFeed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Attachment_organizationId_entityType_entityId_idx" ON "Attachment"("organizationId", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoredOab_organizationId_number_uf_key" ON "MonitoredOab"("organizationId", "number", "uf");

-- CreateIndex
CREATE INDEX "Publication_organizationId_status_idx" ON "Publication"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Publication_organizationId_cnj_idx" ON "Publication"("organizationId", "cnj");

-- CreateIndex
CREATE INDEX "Publication_organizationId_contentHash_idx" ON "Publication"("organizationId", "contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "Publication_organizationId_source_externalId_key" ON "Publication"("organizationId", "source", "externalId");

-- CreateIndex
CREATE INDEX "CalendarEntry_organizationId_court_startDate_idx" ON "CalendarEntry"("organizationId", "court", "startDate");

-- CreateIndex
CREATE INDEX "Deadline_organizationId_status_idx" ON "Deadline"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Deadline_organizationId_processId_idx" ON "Deadline"("organizationId", "processId");

-- CreateIndex
CREATE UNIQUE INDEX "DeadlineVersion_deadlineId_version_key" ON "DeadlineVersion"("deadlineId", "version");

-- CreateIndex
CREATE INDEX "Task_organizationId_status_idx" ON "Task"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Task_organizationId_assigneeId_idx" ON "Task"("organizationId", "assigneeId");

-- CreateIndex
CREATE UNIQUE INDEX "Task_recurrenceId_cycleKey_key" ON "Task"("recurrenceId", "cycleKey");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowTemplate_organizationId_key_version_key" ON "WorkflowTemplate"("organizationId", "key", "version");

-- CreateIndex
CREATE INDEX "Event_organizationId_startsAt_idx" ON "Event"("organizationId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarFeed_tokenHash_key" ON "CalendarFeed"("tokenHash");

-- CreateIndex
CREATE INDEX "CalendarFeed_organizationId_userId_idx" ON "CalendarFeed"("organizationId", "userId");

-- AddForeignKey
ALTER TABLE "DeadlineVersion" ADD CONSTRAINT "DeadlineVersion_deadlineId_fkey" FOREIGN KEY ("deadlineId") REFERENCES "Deadline"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskChecklistItem" ADD CONSTRAINT "TaskChecklistItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =====================================================================
-- RLS das tabelas da fase 3 (mesma política de isolamento por escritório)
-- =====================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Attachment','MonitoredOab','Publication','CalendarEntry','Deadline','DeadlineVersion',
    'Task','TaskChecklistItem','TaskComment','TaskRecurrence','WorkflowTemplate','WorkflowRun',
    'Event','CalendarFeed'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (themis_system() OR "organizationId" = themis_org())
      WITH CHECK (themis_system() OR "organizationId" = themis_org())$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO themis_app', t);
  END LOOP;
END $$;

-- Versões de prazo e de workflow são históricas: a aplicação só insere e lê (10.09, 11.07)
REVOKE UPDATE, DELETE, TRUNCATE ON "DeadlineVersion" FROM themis_app;
REVOKE DELETE, TRUNCATE ON "WorkflowTemplate" FROM themis_app;
