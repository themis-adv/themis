-- Fase 4: novos módulos de permissão nos perfis de sistema já existentes.
-- Perfis personalizados não são alterados (negado por padrão; o administrador concede).
SELECT set_config('app.system', 'on', true);

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'documentos', '["view","create","edit","delete","approve","export"]'::jsonb,
  'contratos',  '["view","create","edit","delete","approve","export"]'::jsonb,
  'timesheet',  '["view","create","edit","delete","approve","export"]'::jsonb)
WHERE "system" AND "key" IN ('admin', 'gestor');

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'documentos', '["view","create","edit","approve","export"]'::jsonb,
  'contratos',  '["view","create","edit","approve"]'::jsonb,
  'timesheet',  '["view","create","edit"]'::jsonb)
WHERE "system" AND "key" = 'advogado';

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'documentos', '["view","create","edit"]'::jsonb,
  'contratos',  '["view","create","edit"]'::jsonb,
  'timesheet',  '["view","create","edit"]'::jsonb)
WHERE "system" AND "key" = 'auxiliar';

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'documentos', '["view"]'::jsonb,
  'contratos',  '["view"]'::jsonb,
  'timesheet',  '["view","approve","export"]'::jsonb)
WHERE "system" AND "key" = 'financeiro';
