-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "billingOptOut" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DocFolder" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "folderId" UUID,
    "category" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "contactId" UUID,
    "caseId" UUID,
    "processId" UUID,
    "contractId" UUID,
    "kind" TEXT NOT NULL DEFAULT 'arquivo',
    "source" TEXT NOT NULL DEFAULT 'upload',
    "isEvidence" BOOLEAN NOT NULL DEFAULT false,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "allowedUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "clientVisible" BOOLEAN NOT NULL DEFAULT false,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "templateId" UUID,
    "reviewStatus" TEXT,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "searchText" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentVersion" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "filename" TEXT,
    "mime" TEXT,
    "size" INTEGER,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT,
    "html" TEXT,
    "scanStatus" TEXT NOT NULL DEFAULT 'nao_verificado',
    "comment" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentTemplate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "requiredVars" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "version" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareLink" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "documentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "contactId" UUID,
    "recipientEmail" TEXT,
    "allowUpload" BOOLEAN NOT NULL DEFAULT false,
    "uploadFolderId" UUID,
    "caseId" UUID,
    "processId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "shareId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "documentId" UUID,
    "ip" TEXT,
    "userAgent" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contract" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "relation" TEXT NOT NULL DEFAULT 'original',
    "parentId" UUID,
    "title" TEXT NOT NULL,
    "contactId" UUID NOT NULL,
    "caseId" UUID,
    "processId" UUID,
    "responsibleId" UUID NOT NULL,
    "scope" TEXT,
    "status" TEXT NOT NULL DEFAULT 'rascunho',
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "sentVersion" INTEGER,
    "signedVersion" INTEGER,
    "signatureLevel" TEXT NOT NULL DEFAULT 'simples',
    "signers" JSONB NOT NULL DEFAULT '[]',
    "fees" JSONB,
    "feesApprovedById" UUID,
    "feesApprovedAt" TIMESTAMP(3),
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "templateId" UUID,
    "documentId" UUID,
    "installmentsGeneratedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractVersion" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "html" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "note" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "version" INTEGER,
    "actorId" UUID,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureRequest" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT,
    "level" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'aguardando',
    "statusReason" TEXT,
    "pdfSha256" TEXT NOT NULL,
    "signers" JSONB NOT NULL DEFAULT '[]',
    "expiresAt" DATE,
    "signedSha256" TEXT,
    "lastSyncAt" TIMESTAMP(3),
    "remindersSent" INTEGER NOT NULL DEFAULT 0,
    "lastReminderAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderCredential" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "secretEnc" TEXT NOT NULL,
    "secretHint" TEXT NOT NULL,
    "webhookTokenHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "statusReason" TEXT,
    "lastCheckAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ProviderCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "credentialId" UUID NOT NULL,
    "eventKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "externalId" TEXT,
    "payload" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "ProviderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinAccount" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "bank" TEXT,
    "agency" TEXT,
    "number" TEXT,
    "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinCategory" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "parentKey" TEXT,
    "version" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostCenter" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "teamId" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CostCenter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinEntry" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "nature" TEXT NOT NULL DEFAULT 'operacional',
    "expenseClass" TEXT,
    "reimburseStatus" TEXT,
    "description" TEXT NOT NULL,
    "contactId" UUID,
    "caseId" UUID,
    "processId" UUID,
    "contractId" UUID,
    "feeAgreementId" UUID,
    "invoiceId" UUID,
    "categoryId" UUID NOT NULL,
    "accountId" UUID,
    "costCenterId" UUID,
    "competence" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'previsto',
    "installment" INTEGER,
    "installments" INTEGER,
    "groupId" UUID,
    "origin" TEXT NOT NULL DEFAULT 'manual',
    "originKey" TEXT,
    "canceledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinMovement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "entryId" UUID,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "occurredAt" DATE NOT NULL,
    "accountId" UUID,
    "method" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "externalId" TEXT,
    "contactId" UUID,
    "reversesId" UUID,
    "note" TEXT,
    "reconciledAt" TIMESTAMP(3),
    "reconciledById" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeeAgreement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "contractId" UUID,
    "caseId" UUID,
    "processId" UUID,
    "modality" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "totalAmount" DECIMAL(14,2),
    "installments" INTEGER,
    "firstDueDate" DATE,
    "successPercent" DECIMAL(5,2),
    "successTrigger" TEXT,
    "successStatus" TEXT,
    "successBaseAmount" DECIMAL(14,2),
    "successConfirmedById" UUID,
    "successConfirmedAt" TIMESTAMP(3),
    "successEvidence" TEXT,
    "hourlyRate" DECIMAL(14,2),
    "financialResponsible" UUID,
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeeAgreement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeEntry" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "caseId" UUID,
    "processId" UUID,
    "taskId" UUID,
    "contactId" UUID,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "minutes" INTEGER,
    "description" TEXT NOT NULL,
    "billable" BOOLEAN NOT NULL DEFAULT true,
    "rate" DECIMAL(14,2),
    "status" TEXT NOT NULL DEFAULT 'rascunho',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "invoiceId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "contactId" UUID NOT NULL,
    "caseId" UUID,
    "issueDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "subtotal" DECIMAL(14,2) NOT NULL,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxes" JSONB NOT NULL DEFAULT '[]',
    "total" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'rascunho',
    "entryId" UUID,
    "notes" TEXT,
    "orgSnapshot" JSONB,
    "createdById" UUID NOT NULL,
    "issuedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Charge" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "credentialId" UUID NOT NULL,
    "externalId" TEXT,
    "customerId" TEXT,
    "method" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "dueDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'criando',
    "providerStatus" TEXT,
    "invoiceUrl" TEXT,
    "bankSlipUrl" TEXT,
    "pixPayload" TEXT,
    "error" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Charge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DunningRule" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "offsets" INTEGER[],
    "channel" TEXT NOT NULL DEFAULT 'email',
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "minIntervalDays" INTEGER NOT NULL DEFAULT 3,
    "maxPerEntry" INTEGER NOT NULL DEFAULT 4,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DunningRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DunningSend" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "offset" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DunningSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StatementLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "description" TEXT NOT NULL,
    "fitId" TEXT,
    "dedupHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "movementId" UUID,
    "reconciledById" UUID,
    "reconciledAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocFolder_organizationId_parentId_name_key" ON "DocFolder"("organizationId", "parentId", "name");

-- CreateIndex
CREATE INDEX "Document_organizationId_folderId_idx" ON "Document"("organizationId", "folderId");

-- CreateIndex
CREATE INDEX "Document_organizationId_caseId_idx" ON "Document"("organizationId", "caseId");

-- CreateIndex
CREATE INDEX "Document_organizationId_processId_idx" ON "Document"("organizationId", "processId");

-- CreateIndex
CREATE INDEX "Document_organizationId_contactId_idx" ON "Document"("organizationId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_documentId_version_key" ON "DocumentVersion"("documentId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentTemplate_organizationId_key_version_key" ON "DocumentTemplate"("organizationId", "key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ShareLink_tokenHash_key" ON "ShareLink"("tokenHash");

-- CreateIndex
CREATE INDEX "ShareLink_organizationId_idx" ON "ShareLink"("organizationId");

-- CreateIndex
CREATE INDEX "ShareEvent_organizationId_shareId_idx" ON "ShareEvent"("organizationId", "shareId");

-- CreateIndex
CREATE INDEX "Contract_organizationId_status_idx" ON "Contract"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_organizationId_number_key" ON "Contract"("organizationId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ContractVersion_contractId_version_key" ON "ContractVersion"("contractId", "version");

-- CreateIndex
CREATE INDEX "ContractEvent_organizationId_contractId_idx" ON "ContractEvent"("organizationId", "contractId");

-- CreateIndex
CREATE INDEX "SignatureRequest_organizationId_contractId_idx" ON "SignatureRequest"("organizationId", "contractId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequest_provider_externalId_key" ON "SignatureRequest"("provider", "externalId");

-- CreateIndex
CREATE INDEX "ProviderCredential_organizationId_provider_idx" ON "ProviderCredential"("organizationId", "provider");

-- CreateIndex
CREATE INDEX "ProviderEvent_organizationId_processedAt_idx" ON "ProviderEvent"("organizationId", "processedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderEvent_provider_eventKey_key" ON "ProviderEvent"("provider", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "FinAccount_organizationId_name_key" ON "FinAccount"("organizationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "FinCategory_organizationId_key_version_key" ON "FinCategory"("organizationId", "key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "CostCenter_organizationId_name_key" ON "CostCenter"("organizationId", "name");

-- CreateIndex
CREATE INDEX "FinEntry_organizationId_type_status_dueDate_idx" ON "FinEntry"("organizationId", "type", "status", "dueDate");

-- CreateIndex
CREATE INDEX "FinEntry_organizationId_contactId_idx" ON "FinEntry"("organizationId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "FinEntry_organizationId_originKey_key" ON "FinEntry"("organizationId", "originKey");

-- CreateIndex
CREATE INDEX "FinMovement_organizationId_occurredAt_idx" ON "FinMovement"("organizationId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinMovement_organizationId_source_externalId_key" ON "FinMovement"("organizationId", "source", "externalId");

-- CreateIndex
CREATE INDEX "FeeAgreement_organizationId_contactId_idx" ON "FeeAgreement"("organizationId", "contactId");

-- CreateIndex
CREATE INDEX "TimeEntry_organizationId_userId_startedAt_idx" ON "TimeEntry"("organizationId", "userId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_organizationId_number_key" ON "Invoice"("organizationId", "number");

-- CreateIndex
CREATE INDEX "Charge_organizationId_entryId_idx" ON "Charge"("organizationId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "Charge_provider_externalId_key" ON "Charge"("provider", "externalId");

-- CreateIndex
CREATE INDEX "DunningSend_organizationId_entryId_idx" ON "DunningSend"("organizationId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "DunningSend_entryId_ruleId_offset_key" ON "DunningSend"("entryId", "ruleId", "offset");

-- CreateIndex
CREATE INDEX "StatementLine_organizationId_accountId_status_idx" ON "StatementLine"("organizationId", "accountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "StatementLine_accountId_dedupHash_key" ON "StatementLine"("accountId", "dedupHash");

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersion" ADD CONSTRAINT "ContractVersion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinMovement" ADD CONSTRAINT "FinMovement_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "FinEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Categoria com lançamentos não pode ser apagada (15.01): a chave estrangeira bloqueia no banco.
ALTER TABLE "FinEntry" ADD CONSTRAINT "FinEntry_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "FinCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Valores monetários sempre positivos; o tipo (receita/despesa, pagamento/estorno) dá o sentido.
ALTER TABLE "FinEntry" ADD CONSTRAINT "FinEntry_amount_pos" CHECK ("amount" > 0);
ALTER TABLE "FinMovement" ADD CONSTRAINT "FinMovement_amount_pos" CHECK ("amount" > 0);
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_amount_pos" CHECK ("amount" > 0);
-- No máximo uma cobrança ativa por lançamento (evita cobrança duplicada — 15.07).
CREATE UNIQUE INDEX "Charge_one_active_per_entry" ON "Charge" ("entryId") WHERE "status" IN ('criando', 'pendente', 'vencida');
-- No máximo uma credencial ativa por provedor e escritório.
CREATE UNIQUE INDEX "ProviderCredential_one_active" ON "ProviderCredential" ("organizationId", "provider") WHERE "revokedAt" IS NULL;

-- =====================================================================
-- RLS das tabelas da fase 4
-- =====================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'DocFolder','Document','DocumentVersion','DocumentTemplate','ShareLink','ShareEvent',
    'Contract','ContractVersion','ContractEvent','SignatureRequest','ProviderCredential','ProviderEvent',
    'FinAccount','FinCategory','CostCenter','FinEntry','FinMovement','FeeAgreement','TimeEntry',
    'Invoice','Charge','DunningRule','DunningSend','StatementLine'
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

-- Históricos imutáveis: versões de documento e contrato, etapas do contrato (13.03, 14.02)
REVOKE UPDATE, DELETE, TRUNCATE ON "DocumentVersion" FROM themis_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "ContractVersion" FROM themis_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "ContractEvent" FROM themis_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "ShareEvent" FROM themis_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "DunningSend" FROM themis_app;
-- Documentos, contratos, lançamentos, movimentos e faturas nunca são apagados: arquivar/cancelar/estornar.
REVOKE DELETE, TRUNCATE ON "Document", "Contract", "FinEntry", "FinMovement", "Invoice", "Charge", "SignatureRequest", "ProviderEvent", "ProviderCredential" FROM themis_app;
