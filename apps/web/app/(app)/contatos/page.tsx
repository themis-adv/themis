'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { SavedViews } from '@/components/saved-views';
import { useSession } from '@/components/session';
import { Badge, ButtonLink, Empty, ErrorBox, Loading, PageHeader, Pagination, Select, Table, useApi } from '@/components/ui';
import { fmtDoc } from '@/lib/api';

function Contacts() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const filters = { q: sp.get('q') ?? '', kind: sp.get('kind') ?? '', isClient: sp.get('isClient') ?? '', page: sp.get('page') ?? '1' };
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const r = useApi(`/contacts?${qs}`);
  const setF = (patch: Record<string, string>) => {
    const next = { ...filters, page: '1', ...patch };
    router.replace(`/contatos?${new URLSearchParams(Object.entries(next).filter(([, v]) => v))}`);
  };
  return (
    <>
      <PageHeader title="Clientes e contatos" actions={<>
        {can('contatos', 'export') && <a href="/api/contacts/export.csv" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50">Exportar CSV</a>}
        {can('contatos', 'edit') && <ButtonLink variant="secondary" href="/contatos/duplicados">Duplicados</ButtonLink>}
        {can('contatos', 'create') && <ButtonLink variant="secondary" href="/contatos/importar">Importar</ButtonLink>}
        {can('contatos', 'create') && <ButtonLink href="/contatos/novo">Novo contato</ButtonLink>}
      </>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_180px_180px]">
        <form onSubmit={(e) => { e.preventDefault(); setF({ q }); }} role="search">
          <label htmlFor="busca" className="mb-1 block text-sm font-medium text-slate-700">Buscar</label>
          <input id="busca" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, e-mail, CPF/CNPJ ou telefone" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </form>
        <Select label="Tipo" value={filters.kind} placeholder="Todos" onChange={(e) => setF({ kind: e.target.value })} options={[{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }]} />
        <Select label="Relação" value={filters.isClient} placeholder="Todos" onChange={(e) => setF({ isClient: e.target.value })} options={[{ value: 'true', label: 'Clientes' }, { value: 'false', label: 'Demais contatos' }]} />
      </div>
      <div className="mb-4"><SavedViews entity="contacts" filters={filters} onApply={(f) => setF(f)} /></div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? (
        <Empty title={filters.q ? 'Nenhum contato encontrado' : 'Nenhum contato cadastrado'} action={can('contatos', 'create') && <ButtonLink href="/contatos/novo">Cadastrar contato</ButtonLink>}>
          Contatos podem ser clientes, partes contrárias, testemunhas, peritos ou correspondentes; o papel é definido em cada caso ou processo.
        </Empty>
      ) : (
        <>
          <Table head={['Nome', 'Documento', 'E-mail', 'Telefone', '']} caption="Lista de contatos">
            {r.data.rows.map((c: any) => (
              <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td><Link href={`/contatos/${c.id}`} className="font-medium text-navy hover:underline dark:text-white">{c.name}</Link> <span className="text-xs text-slate-500">{c.kind}</span></td>
                <td>{fmtDoc(c.document)}</td>
                <td>{c.email ?? '—'}</td>
                <td>{c.phone ?? '—'}</td>
                <td>{c.isClient && <Badge tone="blue">Cliente</Badge>}</td>
              </tr>
            ))}
          </Table>
          <Pagination page={Number(filters.page)} pageSize={25} total={r.data.total} onPage={(p) => setF({ page: String(p) })} />
        </>
      )}
    </>
  );
}
export default function Page() { return <Suspense><Contacts /></Suspense>; }
