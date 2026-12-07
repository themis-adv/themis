'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMembers } from '@/components/members';
import { SavedViews } from '@/components/saved-views';
import { useSession } from '@/components/session';
import { Badge, ButtonLink, Empty, ErrorBox, Loading, PageHeader, Pagination, Select, Table, useApi } from '@/components/ui';
import { label } from '@/lib/api';

const STATUSES = ['aberto', 'em_andamento', 'suspenso', 'concluido', 'arquivado'];

function Cases() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const { options, name } = useMembers();
  const view = sp.get('vista') ?? 'lista';
  const filters = { q: sp.get('q') ?? '', status: sp.get('status') ?? '', responsibleId: sp.get('responsibleId') ?? '', area: sp.get('area') ?? '', tag: sp.get('tag') ?? '', page: sp.get('page') ?? '1' };
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const list = useApi(view === 'lista' ? `/cases?${qs}` : null);
  const kb = useApi(view === 'kanban' ? `/cases/kanban?${new URLSearchParams(Object.entries({ area: filters.area, tag: filters.tag }).filter(([, v]) => v))}` : null);
  const [q, setQ] = useState(filters.q);
  const setF = (p: Record<string, string>) => router.replace(`/casos?${new URLSearchParams(Object.entries({ ...filters, page: '1', vista: view, ...p }).filter(([, v]) => v))}`);
  return (
    <>
      <PageHeader title="Casos" subtitle="Demandas com ou sem processo judicial."
        actions={<>
          <div role="group" aria-label="Visualização" className="flex rounded-lg border border-slate-300 bg-white text-sm">
            {['lista', 'kanban'].map((v) => <button key={v} aria-pressed={view === v} onClick={() => setF({ vista: v })} className={`px-3 py-2 capitalize ${view === v ? 'bg-slate-100 font-medium' : ''}`}>{v}</button>)}
          </div>
          {can('casos', 'create') && <ButtonLink href="/casos/novo">Novo caso</ButtonLink>}
        </>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <form role="search" onSubmit={(e) => { e.preventDefault(); setF({ q }); }}><label htmlFor="q" className="mb-1 block text-sm font-medium">Buscar</label><input id="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Título ou número" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></form>
        {view === 'lista' && <Select label="Status" value={filters.status} placeholder="Todos" onChange={(e) => setF({ status: e.target.value })} options={STATUSES.map((s) => ({ value: s, label: label(s) }))} />}
        {view === 'lista' && <Select label="Responsável" value={filters.responsibleId} placeholder="Todos" onChange={(e) => setF({ responsibleId: e.target.value })} options={options} />}
        <form onSubmit={(e) => { e.preventDefault(); setF({ area: (e.currentTarget.elements.namedItem('area') as HTMLInputElement).value }); }}><label htmlFor="area" className="mb-1 block text-sm font-medium">Área</label><input id="area" name="area" defaultValue={filters.area} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></form>
      </div>
      <div className="mb-4"><SavedViews entity="cases" filters={filters} onApply={(f) => setF(f)} /></div>
      {view === 'lista' && (list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data.rows.length ? (
        <Empty title="Nenhum caso" action={can('casos', 'create') && <ButtonLink href="/casos/novo">Criar caso</ButtonLink>} />
      ) : (
        <>
          <Table head={['Nº', 'Título', 'Cliente', 'Área', 'Responsável', 'Status', 'Acesso']}>
            {list.data.rows.map((c: any) => (
              <tr key={c.id}>
                <td>#{c.number}</td>
                <td><Link className="font-medium text-navy hover:underline dark:text-white" href={`/casos/${c.id}`}>{c.title}</Link>{c.tags?.map((t: string) => <span key={t} className="ml-1"><Badge>{t}</Badge></span>)}</td>
                <td>{c.clientName}</td><td>{c.area ?? '—'}</td><td>{name(c.responsibleId)}</td><td>{label(c.status)}</td><td>{label(c.visibility)}</td>
              </tr>
            ))}
          </Table>
          <Pagination page={Number(filters.page)} pageSize={25} total={list.data.total} onPage={(p) => setF({ page: String(p) })} />
        </>
      ))}
      {view === 'kanban' && (kb.loading ? <Loading /> : kb.error ? <ErrorBox error={kb.error} /> : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {kb.data.map((col: any) => (
            <section key={col.status} aria-label={label(col.status)} className="w-72 shrink-0 rounded-xl bg-slate-100 p-3 dark:bg-slate-900">
              <h2 className="mb-3 flex justify-between px-1 text-sm font-semibold text-navy dark:text-white">{label(col.status)}<span className="text-slate-500">{col.cards.length}</span></h2>
              <ul className="space-y-2">{col.cards.map((c: any) => (
                <li key={c.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-800">
                  <Link href={`/casos/${c.id}`} className="font-medium text-navy hover:underline dark:text-white">#{c.number} {c.title}</Link>
                  <p className="text-xs text-slate-500">{c.clientName} · {name(c.responsibleId)}</p>
                </li>
              ))}</ul>
            </section>
          ))}
          <p className="self-center text-xs text-slate-500">Mudanças de status pedem motivo e ficam no histórico: altere pela ficha do caso.</p>
        </div>
      ))}
    </>
  );
}
export default function Page() { return <Suspense><Cases /></Suspense>; }
