// Catálogo de permissões (RBAC — 03.02). Negado por padrão.

export const MODULES = {
  dashboard: 'Dashboard',
  contatos: 'Clientes e contatos',
  crm: 'CRM e atendimentos',
  casos: 'Casos',
  processos: 'Processos',
  equipe: 'Membros e equipes',
  papeis: 'Perfis de acesso',
  auditoria: 'Auditoria',
  configuracoes: 'Configurações do escritório',
  integracoes: 'Integrações',
  financeiro: 'Financeiro',
  publicacoes: 'Publicações e intimações',
  prazos: 'Prazos',
  tarefas: 'Tarefas e workflows',
  agenda: 'Agenda e audiências',
  documentos: 'Documentos e modelos',
  contratos: 'Contratos e assinaturas',
  timesheet: 'Timesheet (horas)',
  portal: 'Portal do cliente e mensagens',
  ia: 'IA jurídica',
  relatorios: 'Relatórios e exportações',
  lgpd: 'LGPD e titulares',
} as const;

export const ACTIONS = {
  view: 'Visualizar',
  create: 'Criar',
  edit: 'Editar',
  delete: 'Excluir',
  approve: 'Aprovar',
  export: 'Exportar',
} as const;

export type Module = keyof typeof MODULES;
export type Action = keyof typeof ACTIONS;
export type PermissionMap = Partial<Record<Module, Action[]>>;

const ALL = Object.keys(ACTIONS) as Action[];
const all = (): PermissionMap => Object.fromEntries(Object.keys(MODULES).map((m) => [m, [...ALL]]));
const work: Action[] = ['view', 'create', 'edit'];

export const DEFAULT_ROLES: { key: string; name: string; permissions: PermissionMap }[] = [
  { key: 'admin', name: 'Administrador', permissions: all() },
  {
    key: 'gestor',
    name: 'Gestor',
    permissions: { ...all(), papeis: ['view'], configuracoes: ['view', 'edit'] },
  },
  {
    key: 'advogado',
    name: 'Advogado',
    permissions: {
      dashboard: ['view'],
      contatos: [...work, 'export'],
      crm: [...work, 'approve'],
      casos: [...work, 'approve', 'export'],
      processos: [...work, 'approve', 'export'],
      equipe: ['view'],
      integracoes: ['view'],
      publicacoes: [...work, 'approve'],
      prazos: [...work, 'approve'],
      tarefas: [...work, 'approve'],
      agenda: work,
      documentos: [...work, 'approve', 'export'],
      contratos: [...work, 'approve'],
      timesheet: work,
      portal: [...work, 'approve'],
      ia: ['view', 'create'],
      relatorios: ['view', 'export'],
    },
  },
  {
    key: 'auxiliar',
    name: 'Auxiliar',
    permissions: { dashboard: ['view'], contatos: work, crm: ['view'], casos: work, processos: work, equipe: ['view'], publicacoes: work, prazos: work, tarefas: work, agenda: work, documentos: work, contratos: work, timesheet: work, portal: work, ia: ['view', 'create'], relatorios: ['view'] },
  },
  {
    key: 'financeiro',
    name: 'Financeiro',
    permissions: { dashboard: ['view'], contatos: ['view'], financeiro: ALL, casos: ['view'], processos: ['view'], tarefas: work, agenda: ['view'], documentos: ['view'], contratos: ['view'], timesheet: ['view', 'approve', 'export'], portal: ['view'], relatorios: ['view', 'export'] },
  },
];

export function can(perms: PermissionMap | null | undefined, module: Module, action: Action) {
  return !!perms?.[module]?.includes(action);
}

export function sanitizePermissions(input: unknown): PermissionMap {
  const out: PermissionMap = {};
  if (!input || typeof input !== 'object') return out;
  for (const [m, acts] of Object.entries(input as Record<string, unknown>)) {
    if (!(m in MODULES) || !Array.isArray(acts)) continue;
    out[m as Module] = [...new Set(acts.filter((a): a is Action => typeof a === 'string' && a in ACTIONS))];
  }
  return out;
}
