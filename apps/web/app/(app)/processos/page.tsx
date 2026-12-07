'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMembers } from '@/components/members';
import { SavedViews } from '@/components/saved-views';
import { useSession } from '@/components/session';
import { Badge, ButtonLink, Empty, ErrorBox, Loading, PageHeader, Pagination, Select, Table, useApi } from '@/components/ui';
import { fmtDate, label, MONITOR_TONE } from '@/lib/api';


function Processes() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const { options, name } = useMembers();
  const keys = ['q', 'status', 'court', 'area', 'phase', 'responsibleId', 'priority', 'monitoring', 'tag', 'clientId', 'page'];
  const filters = Object.fromEntries(keys.map((k) => [k, sp.get(k) ?? (k === 'page' ? '1' : '')]));
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const list = useApi(`/processes?${qs}`);
  const [q, setQ] = useState(filters.q);
  const setF = (p: Record<string, string>) => router.replace(`/processos?${new URLSearchParams(Object.entries({ ...filters, page: '1', ...p }).filter(([, v]) => v))}`);
  const text = (k: string, lbl: string, ph?: string) => (
    <form onSubmit={(e) => { e.preventDefault(); setF({ [k]: (e.currentTarget.elements.namedItem(k) as HTMLInputElement).value.trim() }); }}>
      <label htmlFor={k} className="mb-1 block text-sm font-medium">{lbl}</label>
      <input id={k} name={k} defaultValue={filters[k]} placeholder={ph} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:bg-slate-900" />
    </form>
  );
  return (
    <>
      <PageHeader title="Processos" subtitle="Processos judiciais e administrativos acompanhados pelo escritório."
        actions={can('processos', 'create') && <ButtonLink href="/processos/novo">Novo processo</ButtonLink>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <form role="search" onSubmit={(e) => { e.preventDefault(); setF({ q }); }}><label htmlFor="q" className="mb-1 block text-sm font-medium">Buscar</label><input id="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número, classe ou assunto" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:bg-slate-900" /></form>
        <Select label="Status" value={filters.status} placeholder="Todos" onChange={(e) => setF({ status: e.target.value })} options={['ativo', 'encerrado', 'arquivado'].map((s) => ({ value: s, label: label(s) }))} />
        {text('court', 'Tribunal', 'TJSP')}
        {text('phase', 'Fase')}
        {text('area', 'Área')}
        <Select label="Responsável" value={filters.responsibleId} placeholder="Todos" onChange={(e) => setF({ responsibleId: e.target.value })} options={options} />
        <Select label="Prioridade" value={filters.priority} placeholder="Todas" onChange={(e) => setF({ priority: e.target.value })} options={['baixa', 'normal', 'alta', 'urgente'].map((s) => ({ value: s, label: label(s) }))} />
        <Select label="Monitoramento" value={filters.monitoring} placeholder="Todos" onChange={(e) => setF({ monitoring: e.target.value })} options={['ativo', 'pendente', 'falha', 'pausado', 'nao_suportado', 'nao_monitorado'].map((s) => ({ value: s, label: label(s) }))} />
        {text('tag', 'Etiqueta')}
      </div>
      {filters.clientId && <p className="mb-3 text-sm">Filtrando por cliente. <button className="text-action underline" onClick={() => setF({ clientId: '' })}>Limpar</button></p>}
      <div className="mb-4"><SavedViews entity="processes" filters={filters} onApply={(f) => setF(f)} /></div>
      {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data.rows.length ? (
        <Empty title="Nenhum processo encontrado" action={can('processos', 'create') && <ButtonLink href="/processos/novo">Cadastrar processo</ButtonLink>}>Processos restritos ou em segredo de justiça só aparecem para quem tem acesso.</Empty>
      ) : (
        <>
          <Table head={['Número', 'Cliente', 'Tribunal / órgão', 'Classe', 'Responsável', 'Monitoramento', 'Última sincronização', 'Status']}>
            {list.data.rows.map((p: any) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap"><Link className="font-medium text-navy hover:underline dark:text-white" href={`/processos/${p.id}`}>{p.cnjFormatted ?? p.nonCnjNumber}</Link>{p.secret && <span className="ml-1"><Badge tone="critico">Segredo</Badge></span>}{p.priority === 'urgente' && <span className="ml-1"><Badge tone="urgente">Urgente</Badge></span>}</td>
                <td>{p.clients.join(', ') || '—'}</td>
                <td>{[p.court, p.organ].filter(Boolean).join(' · ') || '—'}</td>
                <td>{p.className ?? '—'}</td>
                <td>{name(p.responsibleId)}</td>
                <td><Badge tone={MONITOR_TONE[p.monitoring] ?? 'neutral'}>{label(p.monitoring)}</Badge></td>
                <td>{p.lastSyncOkAt ? fmtDate(p.lastSyncOkAt, true) : '—'}</td>
                <td>{label(p.status)}</td>
              </tr>
            ))}
          </Table>
          <Pagination page={Number(filters.page)} pageSize={25} total={list.data.total} onPage={(p) => setF({ page: String(p) })} />
        </>
      )}
    </>
  );
}
export default function Page() { return <Suspense><Processes /></Suspense>; }
