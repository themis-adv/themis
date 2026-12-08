'use client';

import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBox, Loading, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label } from '@/lib/api';

const TONE: Record<string, 'neutral' | 'green' | 'atencao' | 'critico'> = { aberto: 'atencao', enviado: 'neutral', aceito: 'green', recusado: 'critico' };

// 16.04 Envio de documentos pedidos pelo escritório (verificação antivírus no recebimento).
export default function PortalRequests() {
  const r = useApi('/portal/requests');
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const send = async (id: string, f: File | undefined) => {
    if (!f) return;
    const form = new FormData(); form.append('file', f);
    setBusy(id);
    try { await api(`/portal/requests/${id}/upload`, { form }); toast('Arquivo enviado ao escritório'); r.reload(); }
    catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(null); }
  };
  return (
    <>
      <h1 className="text-xl font-semibold text-navy">Envio de documentos</h1>
      <Card>
        {!r.data.length ? <Empty title="O escritório não pediu nenhum documento" /> : (
          <ul className="divide-y divide-slate-100">{r.data.map((x: any) => (
            <li key={x.id} className="py-4 text-sm">
              <p className="font-medium">{x.title} <Badge tone={TONE[x.status]}>{label(x.status)}</Badge></p>
              {x.description && <p className="whitespace-pre-line text-slate-700">{x.description}</p>}
              <p className="text-xs text-slate-500">{x.dueDate ? `Prazo: ${fmtDate(x.dueDate)}` : 'Sem prazo'}{x.reviewNote ? ` · Observação do escritório: ${x.reviewNote}` : ''}</p>
              {x.status === 'aberto' && (
                <label className="mt-2 inline-block">
                  <span className="sr-only">Arquivo para {x.title}</span>
                  <input type="file" disabled={busy === x.id} className="text-sm" onChange={(e) => send(x.id, e.target.files?.[0])} />
                </label>
              )}
              {busy === x.id && <Button size="sm" variant="ghost" loading>Enviando</Button>}
            </li>
          ))}</ul>
        )}
        <p className="mt-3 text-xs text-slate-500">Formatos comuns (PDF, imagens, documentos). Cada arquivo é verificado antes de chegar ao escritório.</p>
      </Card>
    </>
  );
}
