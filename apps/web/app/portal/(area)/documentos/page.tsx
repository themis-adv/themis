'use client';

import { Card, Empty, ErrorBox, Loading, Table, useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';

export default function PortalDocs() {
  const r = useApi('/portal/documents');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  return (
    <>
      <h1 className="text-xl font-semibold text-navy">Documentos</h1>
      <Card>
        {!r.data.length ? <Empty title="Nenhum documento liberado para você" /> : (
          <Table head={['Documento', 'Categoria', 'Atualizado', '']}>{r.data.map((d: any) => (
            <tr key={d.id}><td>{d.title}</td><td>{d.category ? label(d.category) : '—'}</td><td>{fmtDate(d.updatedAt, true)}</td><td><a className="text-action hover:underline" href={`/api/portal/documents/${d.id}/download`}>Baixar</a></td></tr>
          ))}</Table>
        )}
      </Card>
    </>
  );
}
