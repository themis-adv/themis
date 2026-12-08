-- CreateTable
CREATE TABLE "AiAnalysis" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "output" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'sugerida',
    "error" TEXT,
    "usage" JSONB,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "AiAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiAnalysis_organizationId_entityType_entityId_idx" ON "AiAnalysis"("organizationId", "entityType", "entityId");


ALTER TABLE "AiAnalysis" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiAnalysis" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AiAnalysis" USING (themis_system() OR "organizationId" = themis_org()) WITH CHECK (themis_system() OR "organizationId" = themis_org());
GRANT SELECT, INSERT, UPDATE ON "AiAnalysis" TO themis_app;
