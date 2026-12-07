'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { api } from '@/lib/api';

// Escolha de escritório (01.04)
export default function Orgs() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api('/auth/me').then(setMe).catch(() => {}); }, []);
  if (!me) return <AuthCard title="Escritórios"><p className="text-sm" role="status">Carregando…</p></AuthCard>;
  return (
    <AuthCard title="Escolha o escritório" subtitle="Permissões e dados mudam conforme o escritório selecionado.">
      {error && <Notice tone="erro">{error}</Notice>}
      {!me.organizations.length && <p className="text-sm text-slate-600">Você ainda não pertence a nenhum escritório. Peça um convite ao administrador.</p>}
      <ul className="space-y-2">
        {me.organizations.map((o: any) => (
          <li key={o.id}>
            <button className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-left hover:border-action"
              onClick={async () => { try { await api('/auth/select-org', { body: { orgId: o.id } }); router.push('/painel'); } catch (e: any) { setError(e.message); } }}>
              <span><span className="block font-medium text-navy">{o.name}</span><span className="text-xs text-slate-500">{o.role?.name}</span></span>
              {o.id === me.activeOrgId && <span className="text-xs text-action">Atual</span>}
            </button>
          </li>
        ))}
      </ul>
    </AuthCard>
  );
}
