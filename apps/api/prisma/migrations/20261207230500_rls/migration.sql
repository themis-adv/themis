-- THEMIS — Row Level Security (isolamento multi-tenant, item 20.01)
-- A aplicação conecta como themis_app (não é dona das tabelas), então as políticas sempre valem.
-- Contexto por transação:
--   app.org_id  -> escritório ativo
--   app.user_id -> usuário autenticado
--   app.system  -> 'on' apenas em fluxos de autenticação controlados (aceite de convite, login)
-- Sem contexto, nenhuma linha de tabela de negócio é visível (negado por padrão).

CREATE OR REPLACE FUNCTION themis_org() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION themis_user() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION themis_system() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.system', true), '') = 'on' $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'OrganizationVersion','Role','Invite','Team','TeamMember','Notification','SavedView','Tag',
    'Contact','Lead','Attendance','Proposal','Case','LegalProcess','ProcessParty','CaseParty',
    'ProcessLink','ProcessMovement','AccessGrant','ConnectorRun','Counter'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (themis_system() OR "organizationId" = themis_org())
      WITH CHECK (themis_system() OR "organizationId" = themis_org())$p$, t);
  END LOOP;
END $$;

-- Membership: visível no tenant ativo ou do próprio usuário (lista de escritórios)
ALTER TABLE "Membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Membership" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Membership";
CREATE POLICY tenant_isolation ON "Membership"
  USING (themis_system() OR "organizationId" = themis_org() OR "userId" = themis_user())
  WITH CHECK (themis_system() OR "organizationId" = themis_org());

-- Organization: apenas escritórios dos quais o usuário é membro
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Organization" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Organization";
CREATE POLICY tenant_isolation ON "Organization"
  USING (themis_system() OR id = themis_org())
  WITH CHECK (themis_system() OR id = themis_org());

-- AuditLog: somente inserção e leitura; sem UPDATE/DELETE para a aplicação
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_read ON "AuditLog";
DROP POLICY IF EXISTS audit_insert ON "AuditLog";
CREATE POLICY audit_read ON "AuditLog" FOR SELECT
  USING (themis_system() OR "organizationId" = themis_org());
CREATE POLICY audit_insert ON "AuditLog" FOR INSERT
  WITH CHECK (themis_system() OR "organizationId" = themis_org() OR "organizationId" IS NULL);

-- Privilégios do papel da aplicação
GRANT USAGE ON SCHEMA public TO themis_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO themis_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog" FROM themis_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO themis_app;

-- Tabelas criadas por migrações futuras também recebem privilégios (RLS de cada nova tabela deve ser adicionada na própria migração)
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO themis_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO themis_app;
