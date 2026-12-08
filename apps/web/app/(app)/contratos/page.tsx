'use client';

import Link from 'next/link';
import { useState } from 'react';
import { STATUS_TONE } from '@/components/contract-form';
import { useSession } from '@/components/session';
import { Badge, Empty, ErrorBox, Input, Loading, PageHeader, Pagination, Select, Table, useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';

const STATUSES = ['rascunho', 'em_revisao', 'aprovado', 'enviado', 'assinado', 'arquivado', 'cancelado'];

export default function Contracts() {
  const { can } = useSession();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const r = useApi(`/contracts?${new URLSearchParams({ page: String(page), ...(status ? { status } : {}), ...(q.length >= 2 ? { q } : {}) })}`);
  return (
    <>
      <PageHeader title="Contratos" subtitle="Rascunho → revisão → aprovado → enviado → assinado → arquivado. Cada passo fica registrado."
        actions={can('contratos', 'create') ? <Link className="rounded-lg bg-action px-4 py-2 text-sm font-medium text-white" href="/contratos/novo">Novo contrato</Link> : undefined} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input label="Buscar" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Select label="Situação" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="Todas" options={STATUSES.map((s) => ({ value: s, label: label(s) }))} />
      </div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhum contrato" /> : (
        <>
          <Table head={['Nº', 'Contrato', 'Cliente', 'Tipo', 'Situação', 'Atualizado']}>{r.data.rows.map((c: any) => (
            <tr key={c.id}>
              <td>{c.number}</td>
              <td><Link className="font-medium text-action hover:underline" href={`/contratos/${c.id}`}>{c.title}</Link>{c.relation !== 'original' && <span className="text-xs text-slate-500"> · {label(c.relation)}</span>}</td>
              <td>{c.contactName ?? "—"}</td><td>{label(c.kind)}</td>
              <td><Badge tone={STATUS_TONE[c.status]}>{label(c.status)}</Badge></td><td>{fmtDate(c.updatedAt, true)}</td>
            </tr>
          ))}</Table>
          <Pagination page={page} pageSize={25} total={r.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
