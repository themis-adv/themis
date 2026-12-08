-- Fase 3: novos módulos de permissão nos perfis de sistema já existentes.
-- Perfis personalizados não são alterados (negado por padrão; o administrador concede).
-- RLS forçado: a migração atua como processo de sistema sobre todos os escritórios.
SELECT set_config('app.system', 'on', true);

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'publicacoes', '["view","create","edit","delete","approve","export"]'::jsonb,
  'prazos',      '["view","create","edit","delete","approve","export"]'::jsonb,
  'tarefas',     '["view","create","edit","delete","approve","export"]'::jsonb,
  'agenda',      '["view","create","edit","delete","approve","export"]'::jsonb)
WHERE "system" AND "key" IN ('admin', 'gestor');

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'publicacoes', '["view","create","edit","approve"]'::jsonb,
  'prazos',      '["view","create","edit","approve"]'::jsonb,
  'tarefas',     '["view","create","edit","approve"]'::jsonb,
  'agenda',      '["view","create","edit"]'::jsonb)
WHERE "system" AND "key" = 'advogado';

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'publicacoes', '["view","create","edit"]'::jsonb,
  'prazos',      '["view","create","edit"]'::jsonb,
  'tarefas',     '["view","create","edit"]'::jsonb,
  'agenda',      '["view","create","edit"]'::jsonb)
WHERE "system" AND "key" = 'auxiliar';

UPDATE "Role" SET "permissions" = "permissions" || jsonb_build_object(
  'tarefas', '["view","create","edit"]'::jsonb,
  'agenda',  '["view"]'::jsonb)
WHERE "system" AND "key" = 'financeiro';
