'use client';

import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '@/lib/api';

export type Module = 'dashboard' | 'contatos' | 'crm' | 'casos' | 'processos' | 'equipe' | 'papeis' | 'auditoria' | 'configuracoes' | 'integracoes' | 'financeiro' | 'publicacoes' | 'prazos' | 'tarefas' | 'agenda' | 'documentos' | 'contratos' | 'timesheet' | 'portal' | 'ia' | 'relatorios' | 'lgpd';
export type Action = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export interface Me {
  user: { id: string; name: string; email: string; mfaEnabled: boolean; preferences: { locale: string; timezone: string; dateFormat: string; tableDensity: string; theme: string; notifyPrefs: Record<string, boolean> } };
  organizations: { id: string; name: string; logoUrl: string | null; onboardingDoneAt: string | null; role?: { key: string; name: string } }[];
  activeOrgId: string | null;
  role: string | null;
  permissions: Partial<Record<Module, Action[]>>;
}

const Ctx = createContext<{ me: Me | null; reload: () => Promise<void>; can: (m: Module, a: Action) => boolean }>({ me: null, reload: async () => {}, can: () => false });
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children, onReady }: { children: (me: Me) => ReactNode; onReady?: (me: Me) => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const reload = useCallback(async () => {
    const m = await api<Me>('/auth/me');
    setMe(m);
    onReady?.(m);
  }, [onReady]);
  useEffect(() => { reload().catch(() => {}); }, [reload]);
  useEffect(() => {
    if (!me) return;
    const t = me.user.preferences.theme;
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('density-compact', me.user.preferences.tableDensity === 'compact');
  }, [me]);
  const can = useCallback((m: Module, a: Action) => !!me?.permissions?.[m]?.includes(a), [me]);
  if (!me) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500" role="status">Carregando…</div>;
  return <Ctx.Provider value={{ me, reload, can }}>{children(me)}</Ctx.Provider>;
}
