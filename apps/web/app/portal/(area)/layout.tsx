'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ErrorBox, Loading, ToastProvider, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { MeCtx, type PortalMe as Me } from '@/components/portal-me';


const NAV = [
  { href: '/portal', label: 'Início' }, { href: '/portal/documentos', label: 'Documentos' }, { href: '/portal/pedidos', label: 'Envio de documentos' },
  { href: '/portal/mensagens', label: 'Mensagens' }, { href: '/portal/financeiro', label: 'Contratos e pagamentos' },
];

// 16.01 Área do cliente: navegação própria, sem acesso a nada interno do escritório.
export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const me = useApi<Me>('/portal/me');
  const path = usePathname();
  if (me.loading) return <Loading />;
  if (me.error) return <main className="p-6"><ErrorBox error={me.error} onRetry={me.reload} /></main>;
  return (
    <ToastProvider>
      <MeCtx.Provider value={me.data}>
        <div className="min-h-screen bg-canvas">
          <header className="border-b border-slate-200 bg-white">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div><p className="text-sm font-semibold text-navy">{me.data!.organization}</p><p className="text-xs text-slate-500">Portal do cliente · {me.data!.name}</p></div>
              <button className="text-sm text-action hover:underline" onClick={async () => { await api('/portal/logout', { body: {} }).catch(() => undefined); location.href = '/portal/entrar'; }}>Sair</button>
            </div>
            <nav aria-label="Portal" className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-4">
              {NAV.map((n) => {
                const active = n.href === '/portal' ? path === '/portal' || path.startsWith('/portal/processos') : path.startsWith(n.href);
                return <Link key={n.href} href={n.href} aria-current={active ? 'page' : undefined} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active ? 'border-action font-medium text-navy' : 'border-transparent text-slate-600 hover:text-navy'}`}>{n.label}</Link>;
              })}
            </nav>
          </header>
          <main id="conteudo" className="mx-auto max-w-5xl space-y-6 px-4 py-6">{children}</main>
          <footer className="mx-auto max-w-5xl px-4 pb-8 text-xs text-slate-500">As informações aqui são um resumo preparado pelo escritório e não substituem a consulta aos autos. Em caso de dúvida, envie uma mensagem.</footer>
        </div>
      </MeCtx.Provider>
    </ToastProvider>
  );
}
