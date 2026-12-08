'use client';

import clsx from 'clsx';
import { Activity, BarChart3, Bot, CheckSquare, CreditCard, KeyRound, Lock, MessagesSquare, Workflow, Bell, FileText, FileSignature, Wallet, Briefcase, CalendarDays, CalendarRange, ClipboardList, Hourglass, Newspaper, BadgeCheck, Building2, ChevronDown, FolderKanban, Gavel, LayoutDashboard, LogOut, Plug, Plus, Search, Settings, ShieldCheck, User, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Module, useSession } from './session';
import { Modal } from './ui';

const NAV: { href: string; label: string; icon: any; module: Module }[] = [
  { href: '/painel', label: 'Painel', icon: LayoutDashboard, module: 'dashboard' },
  { href: '/contatos', label: 'Clientes e contatos', icon: Users, module: 'contatos' },
  { href: '/crm', label: 'CRM e atendimentos', icon: Briefcase, module: 'crm' },
  { href: '/casos', label: 'Casos', icon: FolderKanban, module: 'casos' },
  { href: '/processos', label: 'Processos', icon: Gavel, module: 'processos' },
  { href: '/publicacoes', label: 'Publicações', icon: Newspaper, module: 'publicacoes' },
  { href: '/prazos', label: 'Prazos', icon: Hourglass, module: 'prazos' },
  { href: '/tarefas', label: 'Tarefas', icon: ClipboardList, module: 'tarefas' },
  { href: '/agenda', label: 'Agenda', icon: CalendarDays, module: 'agenda' },
  { href: '/documentos', label: 'Documentos', icon: FileText, module: 'documentos' },
  { href: '/contratos', label: 'Contratos', icon: FileSignature, module: 'contratos' },
  { href: '/financeiro', label: 'Financeiro', icon: Wallet, module: 'financeiro' },
  { href: '/horas', label: 'Horas (timesheet)', icon: Hourglass, module: 'timesheet' },
  { href: '/portal-cliente', label: 'Portal do cliente', icon: MessagesSquare, module: 'portal' },
  { href: '/relatorios', label: 'Relatórios', icon: BarChart3, module: 'relatorios' },
];
const ADMIN: { href: string; label: string; icon: any; module: Module }[] = [
  { href: '/configuracoes/escritorio', label: 'Escritório', icon: Building2, module: 'configuracoes' },
  { href: '/configuracoes/membros', label: 'Membros e equipes', icon: Users, module: 'equipe' },
  { href: '/configuracoes/perfis', label: 'Perfis de acesso', icon: ShieldCheck, module: 'papeis' },
  { href: '/configuracoes/integracoes', label: 'Integrações', icon: Plug, module: 'integracoes' },
  { href: '/configuracoes/oabs', label: 'OABs monitoradas', icon: BadgeCheck, module: 'configuracoes' },
  { href: '/configuracoes/calendario', label: 'Calendário forense', icon: CalendarRange, module: 'prazos' },
  { href: '/configuracoes/encerramento', label: 'Checklist de encerramento', icon: CheckSquare, module: 'configuracoes' },
  { href: '/configuracoes/ia', label: 'Inteligência artificial', icon: Bot, module: 'configuracoes' },
  { href: '/configuracoes/automacoes', label: 'Automações', icon: Workflow, module: 'configuracoes' },
  { href: '/configuracoes/api', label: 'API e webhooks', icon: KeyRound, module: 'configuracoes' },
  { href: '/configuracoes/lgpd', label: 'Privacidade e LGPD', icon: Lock, module: 'lgpd' },
  { href: '/configuracoes/saude', label: 'Saúde do sistema', icon: Activity, module: 'integracoes' },
  { href: '/configuracoes/plano', label: 'Plano e consumo', icon: CreditCard, module: 'configuracoes' },
  { href: '/configuracoes/auditoria', label: 'Auditoria', icon: Settings, module: 'auditoria' },
];

export function Shell({ children }: { children: ReactNode }) {
  const { me, can } = useSession();
  const path = usePathname();
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const org = me!.organizations.find((o) => o.id === me!.activeOrgId);
  const link = (n: (typeof NAV)[number]) => {
    const active = path === n.href || path.startsWith(n.href + '/');
    return (
      <li key={n.href}>
        <Link href={n.href} aria-current={active ? 'page' : undefined}
          className={clsx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm', active ? 'bg-white/10 font-medium text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white')}>
          <n.icon className="h-4 w-4" aria-hidden />{n.label}
        </Link>
      </li>
    );
  };
  const admin = ADMIN.filter((n) => can(n.module, 'view'));
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 flex-col bg-navy text-white lg:flex">
        <div className="px-5 py-5">
          <Link href="/painel" className="text-lg font-semibold tracking-[0.2em]">THEMIS</Link>
          <p className="mt-0.5 truncate text-xs text-slate-400">{org?.name}</p>
        </div>
        <nav aria-label="Principal" className="flex-1 px-3">
          <ul className="space-y-1">{NAV.filter((n) => can(n.module, 'view')).map(link)}</ul>
          {admin.length > 0 && (
            <>
              <p className="mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Administração</p>
              <ul className="mt-2 space-y-1">{admin.map(link)}</ul>
            </>
          )}
        </nav>
        <p className="px-5 py-4 text-[11px] text-slate-500">Fase 5 · portal, IA, relatórios e LGPD</p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onSearch={() => setSearchOpen(true)} />
        <main id="conteudo" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

function TopBar({ onSearch }: { onSearch: () => void }) {
  const { me, can } = useSession();
  const router = useRouter();
  return (
    <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 sm:px-6">
      <Link href="/painel" className="font-semibold tracking-[0.2em] text-navy lg:hidden dark:text-white">THEMIS</Link>
      <button onClick={onSearch} className="flex flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm text-slate-500 hover:border-slate-300 sm:max-w-md dark:border-slate-700 dark:bg-slate-900">
        <Search className="h-4 w-4" aria-hidden /><span className="flex-1">Buscar clientes, processos, casos…</span>
        <kbd className="hidden rounded border border-slate-300 px-1.5 text-[10px] sm:inline">Ctrl K</kbd>
      </button>
      <div className="ml-auto flex items-center gap-1">
        <Menu label={<><Plus className="h-4 w-4" aria-hidden />Novo</>} buttonClass="bg-action text-white hover:bg-action-hover">
          {can('contatos', 'create') && <MenuLink href="/contatos/novo">Contato</MenuLink>}
          {can('crm', 'create') && <MenuLink href="/crm?novo=lead">Lead</MenuLink>}
          {can('crm', 'create') && <MenuLink href="/crm/atendimentos?novo=1">Atendimento</MenuLink>}
          {can('casos', 'create') && <MenuLink href="/casos/novo">Caso</MenuLink>}
          {can('processos', 'create') && <MenuLink href="/processos/novo">Processo</MenuLink>}
          {can('prazos', 'create') && <MenuLink href="/prazos/novo">Prazo</MenuLink>}
          {can('tarefas', 'create') && <MenuLink href="/tarefas?nova=1">Tarefa</MenuLink>}
          {can('agenda', 'create') && <MenuLink href="/agenda?novo=1">Compromisso</MenuLink>}
          {can('publicacoes', 'create') && <MenuLink href="/publicacoes?nova=1">Publicação (manual)</MenuLink>}
        </Menu>
        <Notifications />
        <Menu label={<><User className="h-4 w-4" aria-hidden /><span className="hidden max-w-[10rem] truncate sm:inline">{me!.user.name}</span><ChevronDown className="h-3 w-3" aria-hidden /></>}>
          <p className="truncate px-3 py-2 text-xs text-slate-500">{me!.user.email}</p>
          <MenuLink href="/perfil">Meu perfil e segurança</MenuLink>
          {me!.organizations.length > 1 && <MenuLink href="/escritorios">Trocar de escritório</MenuLink>}
          <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
            onClick={async () => { await api('/auth/logout', { method: 'POST' }); router.push('/entrar'); }}>
            <LogOut className="h-4 w-4" aria-hidden />Sair
          </button>
        </Menu>
      </div>
    </header>
  );
}

function Menu({ label, children, buttonClass }: { label: ReactNode; children: ReactNode; buttonClass?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, []);
  return (
    <div ref={ref} className="relative">
      <button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={clsx('flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium', buttonClass ?? 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800')}>
        {label}
      </button>
      {open && <div role="menu" onClick={() => setOpen(false)} className="absolute right-0 z-40 mt-1 w-60 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">{children}</div>}
    </div>
  );
}

function MenuLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link role="menuitem" href={href} className="block px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800">{children}</Link>;
}

function Notifications() {
  const [data, setData] = useState<{ rows: any[]; unread: number } | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => api('/notifications').then(setData).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  return (
    <>
      <button onClick={() => { setOpen(true); load(); }} className="relative rounded-lg p-2 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
        aria-label={`Notificações${data?.unread ? `, ${data.unread} não lida(s)` : ''}`}>
        <Bell className="h-5 w-5" aria-hidden />
        {!!data?.unread && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-critical px-1 text-[10px] font-semibold text-white">{data.unread}</span>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Notificações"
        footer={data?.unread ? <button className="text-sm text-action hover:underline" onClick={async () => { await api('/notifications/read', { body: { ids: 'all' } }); load(); }}>Marcar todas como lidas</button> : undefined}>
        {!data?.rows.length ? <p className="text-sm text-slate-500">Nenhuma notificação.</p> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.rows.map((n) => (
              <li key={n.id} className="py-3">
                <Link href={n.link ?? '#'} onClick={async () => { setOpen(false); if (!n.readAt) await api('/notifications/read', { body: { ids: [n.id] } }); load(); }} className="block">
                  <p className={clsx('text-sm', n.readAt ? 'text-slate-600' : 'font-semibold text-slate-900 dark:text-white')}>{!n.readAt && <span className="sr-only">Não lida: </span>}{n.title}</p>
                  {n.body && <p className="text-xs text-slate-500">{n.body}</p>}
                  <p className="mt-0.5 text-[11px] text-slate-400">{new Date(n.createdAt).toLocaleString('pt-BR')}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}

function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[] | null>(null);
  const [active, setActive] = useState(0);
  const router = useRouter();
  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return; }
    const t = setTimeout(() => api(`/search?q=${encodeURIComponent(q.trim())}`).then((r) => { setResults(r.results); setActive(0); }).catch(() => setResults([])), 200);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => { if (!open) { setQ(''); setResults(null); } }, [open]);
  const go = (r: any) => { onClose(); router.push(r.link); };
  return (
    <Modal open={open} onClose={onClose} title="Busca global">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, CPF/CNPJ, número CNJ, título do caso…" aria-label="Termo de busca"
        role="combobox" aria-expanded={!!results?.length} aria-controls="busca-resultados" aria-activedescendant={results?.length ? `res-${active}` : undefined}
        onKeyDown={(e) => {
          if (!results?.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === 'Enter') go(results[active]);
        }}
        className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-action focus:outline-none dark:border-slate-600 dark:bg-slate-900" />
      <ul id="busca-resultados" role="listbox" className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
        {results?.map((r, i) => (
          <li key={`${r.type}-${r.id}`} id={`res-${i}`} role="option" aria-selected={i === active}>
            <button onClick={() => go(r)} className={clsx('flex w-full items-center gap-3 rounded px-2 py-2 text-left', i === active && 'bg-slate-100 dark:bg-slate-800')}>
              <span className="w-16 shrink-0 text-[11px] font-semibold uppercase text-slate-500">{r.type}</span>
              <span className="min-w-0"><span className="block truncate text-sm font-medium">{r.title}</span>{r.subtitle && <span className="block truncate text-xs text-slate-500">{r.subtitle}</span>}</span>
            </button>
          </li>
        ))}
      </ul>
      {results && !results.length && <p className="mt-3 text-sm text-slate-500">Nada encontrado entre os registros que você pode acessar.</p>}
    </Modal>
  );
}
