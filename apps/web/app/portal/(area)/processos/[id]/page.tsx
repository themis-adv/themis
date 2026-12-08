'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, Card, Empty, ErrorBox, Loading, useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';

export default function PortalProcess() {
  const { id } = useParams<{ id: string }>();
  const r = useApi(`/portal/processes/${id}`);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { process: p, updates, events, documents } = r.data;
  return (
    <>
      <div>
        <Link href="/portal" className="text-sm text-action hover:underline">← Início</Link>
        <h1 className="mt-2 text-xl font-semibold text-navy">Processo {p.number}</h1>
        <p className="text-sm text-slate-600">{[p.className, p.court].filter(Boolean).join(' · ')} <Badge>{label(p.status)}</Badge></p>
      </div>
      <Card title="Próximas audiências e perícias">
        {!events.length ? <p className="text-sm text-slate-500">Nada agendado.</p> : (
          <ul className="space-y-2 text-sm">{events.map((e: any) => (
            <li key={e.id}><span className="font-medium">{fmtDate(e.startsAt, true)}</span> — {e.title} <span className="text-slate-500">({label(e.type)}{e.modality ? `, ${label(e.modality)}` : ''})</span>{e.location && <span className="block text-slate-600">{e.location}</span>}</li>
          ))}</ul>
        )}
      </Card>
      <Card title="Andamentos explicados pelo escritório">
        {!updates.length ? <Empty title="Nenhum andamento publicado" /> : (
          <ul className="space-y-4">{updates.map((u: any) => <li key={u.id}><p className="text-xs text-slate-500">{fmtDate(u.publishedAt, true)}</p><p className="font-medium">{u.title}</p><p className="whitespace-pre-line text-sm text-slate-700">{u.body}</p></li>)}</ul>
        )}
      </Card>
      <Card title="Documentos">
        {!documents.length ? <p className="text-sm text-slate-500">Nenhum documento liberado.</p> : (
          <ul className="divide-y divide-slate-100">{documents.map((d: any) => <li key={d.id} className="flex items-center justify-between py-2 text-sm"><span>{d.title}</span><a className="text-action hover:underline" href={`/api/portal/documents/${d.id}/download`}>Baixar</a></li>)}</ul>
        )}
      </Card>
    </>
  );
}
