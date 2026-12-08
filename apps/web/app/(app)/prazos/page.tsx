'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, ButtonLink, Empty, ErrorBox, Input, Loading, PageHeader, Pagination, Select, Table, Tabs, useApi } from '@/components/ui';
import { fmtIso, label, procNumber, URGENCY_TONE } from '@/lib/api';

function Deadlines() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const { options, name } = useMembers();
  const keys = ['open', 'mine', 'status', 'responsibleId', 'needsRecalc', 'from', 'to', 'page'];
  const f = Object.fromEntries(keys.map((k) => [k, sp.get(k) ?? (k === 'page' ? '1' : k === 'open' && !sp.toString() ? 'true' : '')]));
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useApi(`/deadlines?${qs}`);
  const setF = (p: Record<string, string>) => router.replace(`/prazos?${new URLSearchParams(Object.entries({ ...f, page: '1', ...p }).filter(([, v]) => v))}`);
  const tab = f.needsRecalc ? 'recalc' : f.mine ? 'meus' : f.open ? 'abertos' : f.status || 'todos';
  return (
    <>
      <PageHeader title="Prazos" subtitle="Data calculada pelo motor, validada por pessoa. Sem validação, a data é apenas referência."
        actions={<>
          {can('prazos', 'view') && <ButtonLink variant="secondary" href="/configuracoes/calendario">Calendário forense</ButtonLink>}
          {can('prazos', 'create') && <ButtonLink href="/prazos/novo">Novo prazo</ButtonLink>}
        </>} />
      <Tabs value={tab} onChange={(k) => setF({ open: k === 'abertos' || k === 'meus' ? 'true' : '', mine: k === 'meus' ? 'true' : '', needsRecalc: k === 'recalc' ? 'true' : '', status: ['protocolado', 'cumprido', 'cancelado'].includes(k) ? k : '' })}
        tabs={[{ key: 'abertos', label: 'Abertos' }, { key: 'meus', label: 'Meus' }, { key: 'recalc', label: 'Recalcular' }, { key: 'protocolado', label: 'Protocolados' }, { key: 'cumprido', label: 'Cumpridos' }, { key: 'cancelado', label: 'Cancelados' }, { key: 'todos', label: 'Todos' }]} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Select label="Responsável" value={f.responsibleId} onChange={(e) => setF({ responsibleId: e.target.value })} placeholder="Todos" options={options} />
        <Input label="Vence de" type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
        <Input label="até" type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} />
      </div>
      {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data.rows.length ? (
        <Empty title="Nenhum prazo neste filtro" action={can('prazos', 'create') ? <ButtonLink href="/prazos/novo">Novo prazo</ButtonLink> : undefined}>Prazos podem ser criados a partir de uma publicação ou diretamente.</Empty>
      ) : (
        <>
          <Table caption="Prazos" head={['Urgência', 'Prazo', 'Processo', 'Data fatal', 'Interno', 'Responsável', 'Status']}>
            {list.data.rows.map((d: any) => (
              <tr key={d.id}>
                <td>{d.needsRecalc ? <Badge tone="critico">Recalcular</Badge> : d.urgency ? <Badge tone={URGENCY_TONE[d.urgency]}>{label(d.urgency)}</Badge> : '—'}</td>
                <td><Link href={`/prazos/${d.id}`} className="font-medium text-action hover:underline">{d.title}</Link><span className="block text-xs text-slate-500">{label(d.procedure)} · {d.days} dia(s)</span></td>
                <td className="text-xs">{d.process ? procNumber(d.process) : '—'}</td>
                <td className="whitespace-nowrap">{fmtIso(d.effectiveDate)}
                  <span className="block text-xs">{d.confirmed ? <span className="text-emerald-700">Validada</span> : <span className="text-amber-700">Calculada — falta validar</span>}{d.businessDaysLeft != null && d.urgency ? ` · ${d.businessDaysLeft} d.u.` : ''}</span></td>
                <td className="whitespace-nowrap text-xs">{fmtIso(d.internalDate)}</td>
                <td>{name(d.responsibleId)}</td>
                <td>{label(d.status)}</td>
              </tr>
            ))}
          </Table>
          <Pagination page={Number(f.page)} pageSize={25} total={list.data.total} onPage={(n) => setF({ page: String(n) })} />
        </>
      )}
    </>
  );
}

export default function Page() { return <Suspense><Deadlines /></Suspense>; }
